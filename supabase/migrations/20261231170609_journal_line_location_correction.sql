-- Administrative classification correction for posted payments. No reopening,
-- payment replay or GL synchronization. Existing source guards remain active.
set local lock_timeout='5s';
set local statement_timeout='60s';
create schema journal_location_correction_private;
revoke all on schema journal_location_correction_private from public,anon,authenticated,service_role;

create table journal_location_correction_private.write_context(
 transaction_key bigint not null,backend_pid integer not null,journal_line_id bigint not null,
 before_row jsonb not null,new_location_id bigint not null,
 primary key(transaction_key,backend_pid,journal_line_id)
);
create table journal_location_correction_private.history(
 correction_id uuid primary key default gen_random_uuid(),
 journal_id bigint not null references public.journal(journal_id),
 journal_line_id bigint not null references public.journal_line(journal_line_id),
 subsidiary_id bigint not null references public.subsidiaries(subsidiary_id),
 old_location_id bigint references public.locations(location_id),
 new_location_id bigint not null references public.locations(location_id),
 requested_by bigint not null references public.users(user_id),
 reason text not null check(length(btrim(reason))between 20 and 1000),
 actor jsonb not null,before_row jsonb not null,after_row jsonb not null,financial_controls jsonb not null,
 created_at timestamptz not null default clock_timestamp()
);
revoke all on all tables in schema journal_location_correction_private from public,anon,authenticated,service_role;
alter table journal_location_correction_private.write_context enable row level security;
alter table journal_location_correction_private.write_context force row level security;
alter table journal_location_correction_private.history enable row level security;
alter table journal_location_correction_private.history force row level security;
create function journal_location_correction_private.immutable_history()returns trigger
language plpgsql set search_path=pg_catalog as $$begin raise exception using errcode='55000',message='El historial de correcciones es inmutable.';end$$;
revoke all on function journal_location_correction_private.immutable_history()from public,anon,authenticated,service_role;
create trigger correction_history_immutable before update or delete or truncate on journal_location_correction_private.history
 for each statement execute function journal_location_correction_private.immutable_history();

-- A private transaction-scoped row authorizes exactly one location transition.
-- Client settings and JWT metadata cannot create this authorization.
create function journal_location_correction_private.authorized_change(p_old jsonb,p_new jsonb)returns boolean
language sql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from journal_location_correction_private.write_context c
  where c.transaction_key=txid_current()and c.backend_pid=pg_backend_pid()
   and c.journal_line_id=(p_old->>'journal_line_id')::bigint and c.before_row=p_old
   and c.new_location_id=(p_new->>'location_id')::bigint
   and p_old->'location_id'is distinct from p_new->'location_id'
   and(p_new-array['location_id','updated_by_id','updated_by_email','updated_by_name','updated_actor_type','updated_actor_source','updated_execution_context_id'])
     =(p_old-array['location_id','updated_by_id','updated_by_email','updated_by_name','updated_actor_type','updated_actor_source','updated_execution_context_id']))
$$;
revoke all on function journal_location_correction_private.authorized_change(jsonb,jsonb)from public,anon,authenticated,service_role;

-- Preserve both current definitions and all their other branches/signatures/ACLs.
do $patch$ declare definition text;needle text;replacement text;begin
 definition:=pg_get_functiondef('public.pr_protect_payment()'::regprocedure);
 needle:='declare protected boolean;begin';
 replacement:=needle||chr(10)||' if tg_table_name=''journal_line''and tg_op=''UPDATE''and journal_location_correction_private.authorized_change(to_jsonb(old),to_jsonb(new))then return new;end if;';
 if(length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Unexpected payment source guard';end if;
 execute replace(definition,needle,replacement);
 definition:=pg_get_functiondef('public.sync_journal_gl_impacts_trigger()'::regprocedure);
 needle:='begin if current_setting(''nexo.defer_journal_gl_sync'',true)';
 replacement:='begin if tg_op=''UPDATE''and journal_location_correction_private.authorized_change(to_jsonb(old),to_jsonb(new))then return new;end if; if current_setting(''nexo.defer_journal_gl_sync'',true)';
 if(length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Unexpected journal GL synchronization trigger';end if;
 execute replace(definition,needle,replacement);
end$patch$;

create function journal_location_correction_private.assert_administrator()returns bigint
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=public.active_subsidiary_id();begin
 if auth.uid()is null or public.app_user_id()is null or public.app_active_role_id()is null or sid is null or not public.app_is_admin()then
  raise exception using errcode='42501',message='La corrección de ubicación requiere un administrador y una subsidiaria activa.';end if;
 perform public.security_assert_role_access('accounting:journals','edit');return sid;
end$$;
revoke all on function journal_location_correction_private.assert_administrator()from public,anon,authenticated,service_role;

create function journal_location_correction_private.controls(p_journal_id bigint,p_line_id bigint)returns jsonb
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object(
  'journal',md5(to_jsonb(j)::text),
  'lines',(select md5(coalesce(string_agg((case when l.journal_line_id=p_line_id then to_jsonb(l)-array['location_id','updated_by_id','updated_by_email','updated_by_name','updated_actor_type','updated_actor_source','updated_execution_context_id']else to_jsonb(l)end)::text,''order by l.journal_line_id),''))from public.journal_line l where l.journal_id=j.journal_id),
  'transaction',(select md5(to_jsonb(t)::text)from public."transaction"t where t.transaction_id=j.transaction_id),
  'gl',(select md5(coalesce(string_agg(to_jsonb(g)::text,''order by gl_impact_id),''))from public.gl_impact g where g.transaction_id=j.transaction_id),
  'bank',(select md5(coalesce(string_agg(to_jsonb(b)::text,''order by bank_tran_id),''))from public.bank_transaction b where b.transaction_id=j.transaction_id),
  'bankAccount',(select md5(coalesce(string_agg(to_jsonb(b)::text,''order by b.bank_account_id),''))from public.bank_account b where b.bank_account_id in(select c.bank_account_id from public.bank_check c where c.journal_id=j.journal_id)),
  'payment',(select md5(coalesce(string_agg(to_jsonb(c)::text,''order by check_id),''))from public.bank_check c where c.journal_id=j.journal_id),
  'paymentLines',(select md5(coalesce(string_agg(to_jsonb(l)::text,''order by check_line_id),''))from public.bank_check_line l join public.bank_check c using(check_id)where c.journal_id=j.journal_id),
  'request',(select md5(coalesce(string_agg(to_jsonb(r)::text,''order by to_jsonb(r)::text),''))from public.solicitudes_pago r where r.journal_id=j.journal_id),
  'period',(select md5(to_jsonb(p)::text)from public.fiscal_periods p where p.fiscal_period_id=j.fiscal_period_id)
 )from public.journal j where j.journal_id=p_journal_id
$$;
revoke all on function journal_location_correction_private.controls(bigint,bigint)from public,anon,authenticated,service_role;

create function journal_location_correction_private.apply_correction(p_journal_id bigint,p_line_id bigint,p_location_id bigint,p_expected_revision text,p_reason text,p_subsidiary_id bigint,p_requested_by bigint)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp set lock_timeout='5s' as $$
declare j public.journal;l public.journal_line;after_line jsonb;before_controls jsonb;after_controls jsonb;correction_key uuid;affected integer;actor jsonb;
begin
 if p_journal_id is null or p_journal_id<=0 or p_line_id is null or p_line_id<=0 or p_location_id is null or p_location_id<=0
  or p_expected_revision is null or p_expected_revision!~'^[a-f0-9]{32}$'or p_reason is null or length(btrim(p_reason))not between 20 and 1000 then
  raise exception using errcode='22023',message='Seleccione la partida y ubicación e indique un motivo de 20 a 1000 caracteres.';end if;
 select * into j from public.journal where journal_id=p_journal_id and subsidiary_id=p_subsidiary_id;
 if not found then raise exception using errcode='42501',message='El asiento no está disponible.';end if;
 -- DB maintenance is owner-only and retains its real SYSTEM_JOB audit identity.
 -- The explicit requester must independently be an active administrator with access.
 if not exists(select 1 from public.users u join public.user_subsidiaries us using(user_id)
  join public.user_roles ur using(user_id)join public.roles r using(role_id)
  where u.user_id=p_requested_by and u.is_active and us.subsidiary_id=j.subsidiary_id
   and lower(r.role_name)in('administrador','administrator','admin'))then
  raise exception using errcode='42501',message='El administrador solicitante no tiene acceso a esta subsidiaria.';end if;
 perform 1 from public.bank_account b where b.bank_account_id in(select c.bank_account_id from public.bank_check c where c.journal_id=j.journal_id)order by b.bank_account_id for update;
 perform 1 from public.solicitudes_pago r where r.journal_id=j.journal_id for update;
 perform 1 from public.bank_check c where c.journal_id=j.journal_id for update;
 select * into j from public.journal where journal_id=p_journal_id and subsidiary_id=p_subsidiary_id for update;
 if not found then raise exception using errcode='42501',message='El asiento cambió de subsidiaria.';end if;
 select * into l from public.journal_line where journal_line_id=p_line_id and journal_id=j.journal_id for update;
 if not found then raise exception using errcode='42501',message='La partida no pertenece al asiento seleccionado.';end if;
 if not exists(select 1 from public.chart_accounts a where a.account_id=l.account_id and a.category in('Costo','Gasto'))then
  raise exception using errcode='55000',message='Seleccione una partida de costo o gasto.';end if;
 if j.status<>'CONTABILIZADO'or not exists(select 1 from public.bank_check c join public.solicitudes_pago r on r.check_id=c.check_id
  where c.journal_id=j.journal_id and c.transaction_id=j.transaction_id and c.subsidiary_id=j.subsidiary_id and c.status in('APROBADA','APROBADO')and r.journal_id=j.journal_id and r.estado='APLICADO')then
  raise exception using errcode='55000',message='Esta corrección solo está disponible en partidas de cheques o transferencias de solicitudes aplicadas.';end if;
 if not exists(select 1 from public.locations loc join public.location_subsidiaries s using(location_id)where loc.location_id=p_location_id and s.subsidiary_id=j.subsidiary_id)then
  raise exception using errcode='42501',message='La ubicación no está habilitada para esta subsidiaria.';end if;
 if md5(to_jsonb(l)::text)<>p_expected_revision then raise exception using errcode='PJL01',message='La partida cambió. Vuelva a revisarla antes de confirmar.';end if;
 if l.location_id=p_location_id then return jsonb_build_object('success',true,'unchanged',true,'journalId',j.journal_id,'lineId',l.journal_line_id,'locationId',p_location_id);end if;
 before_controls:=journal_location_correction_private.controls(j.journal_id,l.journal_line_id);
 actor:=public.resolve_audit_actor();
 insert into journal_location_correction_private.write_context(transaction_key,backend_pid,journal_line_id,before_row,new_location_id)
 values(txid_current(),pg_backend_pid(),l.journal_line_id,to_jsonb(l),p_location_id);
 update public.journal_line set location_id=p_location_id where journal_line_id=l.journal_line_id returning to_jsonb(journal_line)into after_line;
 get diagnostics affected=row_count;if affected<>1 then raise exception using errcode='PJL01',message='La partida cambió. No se aplicó la corrección.';end if;
 if(after_line->>'location_id')::bigint<>p_location_id or not journal_location_correction_private.authorized_change(to_jsonb(l),after_line)then
  raise exception using errcode='55000',message='La operación intentó cambiar datos distintos de la ubicación.';end if;
 after_controls:=journal_location_correction_private.controls(j.journal_id,l.journal_line_id);
 if before_controls is distinct from after_controls then raise exception using errcode='55000',message='La corrección alteraría otros datos del asiento o del pago; se canceló completa.';end if;
 delete from journal_location_correction_private.write_context where transaction_key=txid_current()and backend_pid=pg_backend_pid()and journal_line_id=l.journal_line_id;
 insert into journal_location_correction_private.history(journal_id,journal_line_id,subsidiary_id,old_location_id,new_location_id,requested_by,reason,actor,before_row,after_row,financial_controls)
 values(j.journal_id,l.journal_line_id,j.subsidiary_id,l.location_id,p_location_id,p_requested_by,btrim(p_reason),actor,to_jsonb(l),after_line,before_controls)returning correction_id into correction_key;
 perform public.record_system_event('JOURNAL_LINE_LOCATION_CORRECTION','journal-line','Corrección administrativa de ubicación.','EXITOSA',jsonb_build_object(
  'correctionId',correction_key,'journalId',j.journal_id,'journalLineId',l.journal_line_id,'subsidiaryId',j.subsidiary_id,
  'oldLocationId',l.location_id,'newLocationId',p_location_id,'reason',btrim(p_reason),'requestedBy',p_requested_by,'actor',actor,'before',to_jsonb(l),'after',after_line,'financialControls',before_controls));
 return jsonb_build_object('success',true,'unchanged',false,'correctionId',correction_key,'journalId',j.journal_id,'lineId',l.journal_line_id,'locationId',p_location_id);
end$$;
revoke all on function journal_location_correction_private.apply_correction(bigint,bigint,bigint,text,text,bigint,bigint)from public,anon,authenticated,service_role;

create function public.journal_line_location_correction_options(p_journal_id bigint)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=journal_location_correction_private.assert_administrator();j public.journal;begin
 select * into j from public.journal where journal_id=p_journal_id and subsidiary_id=sid;
 if not found then raise exception using errcode='42501',message='El asiento no está disponible en la subsidiaria activa.';end if;
 if j.status<>'CONTABILIZADO'or not exists(select 1 from public.bank_check c join public.solicitudes_pago r on r.check_id=c.check_id where c.journal_id=j.journal_id and c.transaction_id=j.transaction_id and c.subsidiary_id=j.subsidiary_id and c.status in('APROBADA','APROBADO')and r.journal_id=j.journal_id and r.estado='APLICADO')then
  return jsonb_build_object('available',false);end if;
 return jsonb_build_object('available',true,'journalId',j.journal_id,'journalNumber',j.journal_number,'subsidiaryId',sid,
  'lines',(select jsonb_agg(jsonb_build_object('id',l.journal_line_id,'accountNumber',a.account_number,'accountName',a.account_name,
   'note',l.note,'debit',l.debit,'credit',l.credit,'locationId',l.location_id,'locationName',loc.name,'revision',md5(to_jsonb(l)::text))order by l.journal_line_id)
   from public.journal_line l join public.chart_accounts a using(account_id)left join public.locations loc using(location_id)where l.journal_id=j.journal_id and a.category in('Costo','Gasto')),
  'locations',(select coalesce(jsonb_agg(jsonb_build_object('id',loc.location_id,'name',loc.name)order by loc.name,loc.location_id),'[]')from public.locations loc join public.location_subsidiaries s using(location_id)where s.subsidiary_id=sid),
  'history',(select coalesce(jsonb_agg(jsonb_build_object('id',h.correction_id,'lineId',h.journal_line_id,'locationName',loc.name,'reason',h.reason,'createdAt',h.created_at)order by h.created_at desc),'[]')from journal_location_correction_private.history h join public.locations loc on loc.location_id=h.new_location_id where h.journal_id=j.journal_id));
end$$;
revoke all on function public.journal_line_location_correction_options(bigint)from public,anon,authenticated,service_role;
grant execute on function public.journal_line_location_correction_options(bigint)to authenticated;

create function public.correct_journal_line_location(p_journal_id bigint,p_line_id bigint,p_location_id bigint,p_expected_revision text,p_reason text)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=journal_location_correction_private.assert_administrator();begin
 if not exists(select 1 from public.journal where journal_id=p_journal_id and subsidiary_id=sid)then raise exception using errcode='42501',message='El asiento no está disponible en la subsidiaria activa.';end if;
 return journal_location_correction_private.apply_correction(p_journal_id,p_line_id,p_location_id,p_expected_revision,p_reason,sid,public.app_user_id());
end$$;
revoke all on function public.correct_journal_line_location(bigint,bigint,bigint,text,text)from public,anon,authenticated,service_role;
grant execute on function public.correct_journal_line_location(bigint,bigint,bigint,text,text)to authenticated;
notify pgrst,'reload schema';

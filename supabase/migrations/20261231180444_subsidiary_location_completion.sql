-- Complete missing location metadata only when the company has one mapped
-- location. Owner-only, revision checked, source validated and fully audited.
set local lock_timeout='5s';
set local statement_timeout='60s';

-- The authorized rollout is limited to this one company. Resolve its natural
-- name unambiguously; never infer approval for other subsidiaries.
create function journal_location_correction_private.in_completion_scope(p_sid bigint)returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select count(*)=1 and coalesce(bool_and(s.subsidiary_id=p_sid),false)
 from public.subsidiaries s where s.name='S.T.T. HOLDINGS LIMITED'
$$;
revoke all on function journal_location_correction_private.in_completion_scope(bigint)from public,anon,authenticated,service_role;

create function journal_location_correction_private.inherit_location()returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;header_location bigint;matches integer;sole bigint;
begin
 if new.location_id is not null then return new;end if;
 if tg_table_name='journal_line'then
  select subsidiary_id,location_id into sid,header_location from public.journal where journal_id=new.journal_id;
 else
  select subsidiary_id into sid from public.opening_balance_runs where id=new.run_id;
 end if;
 if not journal_location_correction_private.in_completion_scope(sid)then return new;end if;
 if header_location is not null and exists(select 1 from public.location_subsidiaries where subsidiary_id=sid and location_id=header_location)then
  new.location_id:=header_location;return new;end if;
 select count(*),min(m.location_id)into matches,sole from public.location_subsidiaries m join public.locations l using(location_id)where m.subsidiary_id=sid;
 if matches=1 then new.location_id:=sole;end if;
 return new;
end$$;
revoke all on function journal_location_correction_private.inherit_location()from public,anon,authenticated,service_role;
create trigger b_inherit_journal_line_location before insert on public.journal_line for each row when(new.location_id is null)execute function journal_location_correction_private.inherit_location();
create trigger b_inherit_opening_line_location before insert on public.opening_balance_lines for each row when(new.location_id is null)execute function journal_location_correction_private.inherit_location();

-- Retain every ordinary branch of both guards. The existing private ticket
-- proves an exact location-only transition, never a posting-session flag.
do $patch$declare signature text;definition text;needle text:=E'\nbegin\n';replacement text;begin
 replacement:=needle||$guard$
 if tg_table_name='journal_line'and tg_op='UPDATE'and current_user not in('authenticated','anon','service_role')then
  if exists(select 1 from public.journal source where source.journal_id=old.journal_id and journal_location_correction_private.in_completion_scope(source.subsidiary_id))then
   if journal_location_correction_private.authorized_change(to_jsonb(old),to_jsonb(new))then return new;end if;
  end if;
 end if;
$guard$;
 foreach signature in array array['public.protect_opening_journal_mutation()','public.guard_pending_reclassification_journal_line()']loop
  definition:=replace(pg_get_functiondef(signature::regprocedure),E'\r\n',E'\n');
  if(length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Unexpected location source guard: %',signature;end if;
  execute replace(definition,needle,replacement);
 end loop;
end$patch$;

create function journal_location_correction_private.subsidiary_plan(p_sid bigint)returns jsonb
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object(
 'lines',(select coalesce(jsonb_agg(to_jsonb(l)order by l.journal_line_id),'[]'::jsonb)from public.journal_line l join public.journal j using(journal_id)where j.subsidiary_id=p_sid and j.status='CONTABILIZADO'and l.location_id is null),
 'opening',(select coalesce(jsonb_agg(to_jsonb(l)order by l.id),'[]'::jsonb)from public.opening_balance_lines l join public.opening_balance_runs r on r.id=l.run_id where r.subsidiary_id=p_sid and r.status='POSTED'and l.location_id is null))
$$;
revoke all on function journal_location_correction_private.subsidiary_plan(bigint)from public,anon,authenticated,service_role;

create function journal_location_correction_private.subsidiary_controls(p_sid bigint,p_lines bigint[],p_opening bigint[])returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare spec record;digest text;result jsonb:='{}';expression text;
begin
 -- Each predicate is a constant, never caller-provided SQL. Row ordering is
 -- based on the same payload that is hashed, including every financial field.
 for spec in select *from(values
 ('journal','x.subsidiary_id=$1',''),
 ('journal_line','x.journal_id in(select journal_id from public.journal where subsidiary_id=$1)','LINE'),
 ('transaction','x.subsidiary_id=$1',''),('gl_impact','x.subsidiary_id=$1',''),
 ('fiscal_periods','x.subsidiary_id=$1',''),('bank_account','x.subsidiary_id=$1',''),
 ('bank_transaction','x.bank_account_id in(select bank_account_id from public.bank_account where subsidiary_id=$1)',''),
 ('bank_transfer','x.subsidiary_id=$1',''),('bank_check','x.subsidiary_id=$1',''),
 ('bank_check_line','x.check_id in(select check_id from public.bank_check where subsidiary_id=$1)',''),
 ('solicitudes_pago','x.journal_id in(select journal_id from public.journal where subsidiary_id=$1)',''),
 ('supplier_payment','x.journal_id in(select journal_id from public.journal where subsidiary_id=$1)',''),
 ('supplier_payment_application','x.payment_id in(select p.payment_id from public.supplier_payment p join public.journal j using(journal_id)where j.subsidiary_id=$1)',''),
 ('supplier_payment_withholding','x.payment_id in(select p.payment_id from public.supplier_payment p join public.journal j using(journal_id)where j.subsidiary_id=$1)',''),
 ('supplier_advance_application','x.payment_id in(select p.payment_id from public.supplier_payment p join public.journal j using(journal_id)where j.subsidiary_id=$1)',''),
 ('fx_revaluation_runs','x.subsidiary_id=$1',''),('opening_balance_runs','x.subsidiary_id=$1',''),
 ('activos_fijos_propuestas','x.subsidiary_id=$1',''),
 ('opening_balance_lines','x.run_id in(select id from public.opening_balance_runs where subsidiary_id=$1)','OPENING'),
 ('opening_pending_invoice_items','x.subsidiary_id=$1',''),
 ('pending_invoice_reversal','x.reversal_journal_id in(select journal_id from public.journal where subsidiary_id=$1)or x.source_journal_id in(select journal_id from public.journal where subsidiary_id=$1)',''),
 ('pending_invoice_reclassification_items','x.source_journal_id in(select journal_id from public.journal where subsidiary_id=$1)or x.reclassification_journal_id in(select journal_id from public.journal where subsidiary_id=$1)','')
 )v(table_name,predicate,kind)loop
  expression:='to_jsonb(x)';
  if spec.kind<>''then expression:=format('case when x.%I=any($%s)then to_jsonb(x)-array[''location_id'',''updated_by_id'',''updated_by_email'',''updated_by_name'',''updated_actor_type'',''updated_actor_source'',''updated_execution_context_id'']else to_jsonb(x)end',case when spec.kind='LINE'then'journal_line_id'else'id'end,case when spec.kind='LINE'then'2'else'3'end);end if;
  execute format('select md5(coalesce(string_agg(payload::text,''''order by payload::text),''''))from(select %s payload from public.%I x where %s)q',expression,spec.table_name,spec.predicate)into digest using p_sid,p_lines,p_opening;
  result:=result||jsonb_build_object(spec.table_name,digest);
 end loop;
 return result;
end$$;
revoke all on function journal_location_correction_private.subsidiary_controls(bigint,bigint[],bigint[])from public,anon,authenticated,service_role;

create function journal_location_correction_private.complete_subsidiary_locations(p_sid bigint,p_location bigint,p_revision text,p_reason text,p_requested_by bigint)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp set lock_timeout='5s' as $$
declare plan jsonb;item jsonb;after_line jsonb;before_controls jsonb;after_controls jsonb;actor jsonb;line_ids bigint[];opening_ids bigint[];
 line_count integer;opening_count integer;affected integer;batch uuid:=gen_random_uuid();correction_id uuid;
begin
 if not journal_location_correction_private.in_completion_scope(p_sid)then raise exception using errcode='42501',message='La corrección está habilitada únicamente para S.T.T. HOLDINGS LIMITED.';end if;
 if p_sid is null or p_sid<=0 or p_location is null or p_location<=0 or p_revision is null or p_revision!~'^[a-f0-9]{32}$'
  or p_reason is null or length(btrim(p_reason))not between 20 and 1000 then raise exception using errcode='22023',message='Revise subsidiaria, ubicación, revisión y motivo.';end if;
 if not exists(select 1 from public.users u join public.user_roles ur using(user_id)join public.roles r using(role_id)join public.user_subsidiaries s using(user_id)
  where u.user_id=p_requested_by and u.is_active and s.subsidiary_id=p_sid and lower(r.role_name)in('administrador','administrator','admin'))then
  raise exception using errcode='42501',message='El administrador solicitante no tiene acceso a esta subsidiaria.';end if;
 perform 1 from public.location_subsidiaries where subsidiary_id=p_sid for share;
 if(select count(*)from public.location_subsidiaries s join public.locations l using(location_id)where s.subsidiary_id=p_sid)<>1
  or not exists(select 1 from public.location_subsidiaries s join public.locations l using(location_id)where s.subsidiary_id=p_sid and l.location_id=p_location)then
  raise exception using errcode='42501',message='La corrección masiva requiere una única ubicación habilitada.';end if;
 -- Lock authoritative source rows before the journals and their lines.
 perform 1 from public.fx_revaluation_runs where subsidiary_id=p_sid order by run_id for update;
 perform 1 from public.opening_balance_runs where subsidiary_id=p_sid order by id for update;
 perform 1 from public.bank_transfer where subsidiary_id=p_sid order by transfer_id for update;
 perform 1 from public.bank_account where subsidiary_id=p_sid order by bank_account_id for update;
 perform 1 from public.bank_check where subsidiary_id=p_sid order by check_id for update;
 perform 1 from public.supplier_payment p where p.journal_id in(select journal_id from public.journal where subsidiary_id=p_sid)order by payment_id for update;
 perform 1 from public.journal where subsidiary_id=p_sid order by journal_id for update;
 perform 1 from public.journal_line l where l.journal_id in(select journal_id from public.journal where subsidiary_id=p_sid)order by journal_line_id for update;
 perform 1 from public.opening_balance_lines l where l.run_id in(select id from public.opening_balance_runs where subsidiary_id=p_sid)order by id for update;
 plan:=journal_location_correction_private.subsidiary_plan(p_sid);
 if md5(plan::text)<>p_revision then raise exception using errcode='PJL01',message='Las partidas cambiaron; vuelva a revisar la propuesta.';end if;
 select coalesce(array_agg((x->>'journal_line_id')::bigint),'{}')into line_ids from jsonb_array_elements(plan->'lines')x;
 select coalesce(array_agg((x->>'id')::bigint),'{}')into opening_ids from jsonb_array_elements(plan->'opening')x;
 line_count:=cardinality(line_ids);opening_count:=cardinality(opening_ids);
 if line_count+opening_count>10000 then raise exception using errcode='22023',message='Revise un lote de menor tamaño.';end if;
 -- Reject unrecognized sources rather than using a journal label as proof.
 if exists(select 1 from public.journal j where j.journal_id in(select l.journal_id from public.journal_line l where l.journal_line_id=any(line_ids))and(
  not exists(select 1 from public."transaction"t where t.transaction_id=j.transaction_id and t.subsidiary_id=p_sid)
  or (
   (j.fx_revaluation_run_id is not null and exists(select 1 from public.fx_revaluation_runs r where r.run_id=j.fx_revaluation_run_id and r.subsidiary_id=p_sid and r.status in('CONTABILIZADO','REVERSADO')and j.journal_id=any(array[r.journal_id,r.reversal_journal_id,r.cancellation_journal_id,r.cancellation_reversal_id])))
   or(j.journal_type='APERTURA'and exists(select 1 from public.opening_balance_runs r where r.journal_id=j.journal_id and r.subsidiary_id=p_sid and r.status='POSTED'))
   or(j.journal_type='Transferencia bancaria'and journal_location_correction_private.is_approved_transfer(j.journal_id))
   or(j.journal_type in('TRANSFERENCIA','CHEQUE')and exists(select 1 from public.bank_check c join public.bank_account b using(bank_account_id)where c.journal_id=j.journal_id and c.transaction_id=j.transaction_id and c.subsidiary_id=p_sid and b.subsidiary_id=p_sid and c.status in('APROBADA','APROBADO')))
   or(j.journal_type='PAGO_PROVEEDOR'and exists(select 1 from public.supplier_payment p join public.bank_account b using(bank_account_id)where p.journal_id=j.journal_id and p.transaction_id=j.transaction_id and b.subsidiary_id=p_sid and p.status='APROBADO'))
   or(j.journal_type='Reversión de Pendiente de Facturar'and exists(select 1 from public.pending_invoice_reversal r where r.reversal_journal_id=j.journal_id and(exists(select 1 from public.journal source where source.journal_id=r.source_journal_id and source.subsidiary_id=p_sid)or exists(select 1 from public.opening_pending_invoice_items source where source.id=r.source_opening_pending_id and source.subsidiary_id=p_sid))))
  )is not true))then raise exception using errcode='55000',message='Una partida requiere revisión de su documento de origen.';end if;
 if exists(select 1 from public.journal_line l join public.journal j using(journal_id)where l.journal_line_id=any(line_ids)and j.journal_type='APERTURA'and not exists(select 1 from public.opening_balance_lines source join public.opening_balance_runs r on r.id=source.run_id where source.id=l.opening_balance_line_id and r.journal_id=j.journal_id and source.account_id=l.account_id and(source.location_id is null or source.location_id=p_location)))then
  raise exception using errcode='55000',message='Revise la ubicación y trazabilidad de la apertura.';end if;
 if exists(select 1 from public.opening_balance_lines source join public.opening_balance_runs r on r.id=source.run_id
  where source.id=any(opening_ids)and(not exists(select 1 from public.journal j join public."transaction"t using(transaction_id)
   where j.journal_id=r.journal_id and j.subsidiary_id=p_sid and t.subsidiary_id=p_sid and j.status='CONTABILIZADO')
   or exists(select 1 from public.journal_line l where l.opening_balance_line_id=source.id and l.location_id is not null and l.location_id<>p_location)))then
  raise exception using errcode='55000',message='La apertura no coincide con el asiento y la ubicación propuestos.';end if;
 before_controls:=journal_location_correction_private.subsidiary_controls(p_sid,line_ids,opening_ids);actor:=public.resolve_audit_actor();
 insert into journal_location_correction_private.write_context(transaction_key,backend_pid,journal_line_id,before_row,new_location_id)
 select txid_current(),pg_backend_pid(),(x->>'journal_line_id')::bigint,x,p_location from jsonb_array_elements(plan->'lines')x;
 update public.opening_balance_lines set location_id=p_location where id=any(opening_ids)and location_id is null;
 get diagnostics affected=row_count;if affected<>opening_count then raise exception using errcode='PJL01',message='Cambió la apertura; se canceló la corrección.';end if;
 for item in select value from jsonb_array_elements(plan->'opening')loop
  select to_jsonb(l)into after_line from public.opening_balance_lines l where l.id=(item->>'id')::bigint;
  if(after_line->>'location_id')::bigint is distinct from p_location or(after_line-array['location_id','updated_by_id','updated_by_email','updated_by_name','updated_actor_type','updated_actor_source','updated_execution_context_id'])
   is distinct from(item-array['location_id','updated_by_id','updated_by_email','updated_by_name','updated_actor_type','updated_actor_source','updated_execution_context_id'])then
   raise exception using errcode='55000',message='Se intentó cambiar un dato distinto de ubicación en la apertura.';end if;
 end loop;
 update public.journal_line set location_id=p_location where journal_line_id=any(line_ids)and location_id is null;
 get diagnostics affected=row_count;if affected<>line_count then raise exception using errcode='PJL01',message='Cambiaron las partidas; se canceló la corrección.';end if;
 for item in select value from jsonb_array_elements(plan->'lines')loop
  select to_jsonb(l)into after_line from public.journal_line l where l.journal_line_id=(item->>'journal_line_id')::bigint;
  if not journal_location_correction_private.authorized_change(item,after_line)then raise exception using errcode='55000',message='Se intentó cambiar un dato distinto de ubicación.';end if;
 end loop;
 after_controls:=journal_location_correction_private.subsidiary_controls(p_sid,line_ids,opening_ids);
 if before_controls is distinct from after_controls then raise exception using errcode='55000',message='La corrección alteraría datos contables; se canceló completa.';end if;
 for item in select value from jsonb_array_elements(plan->'lines')loop
  select to_jsonb(l)into after_line from public.journal_line l where l.journal_line_id=(item->>'journal_line_id')::bigint;
  insert into journal_location_correction_private.history(journal_id,journal_line_id,subsidiary_id,old_location_id,new_location_id,requested_by,reason,actor,before_row,after_row,financial_controls)
  values((item->>'journal_id')::bigint,(item->>'journal_line_id')::bigint,p_sid,null,p_location,p_requested_by,btrim(p_reason),actor,item,after_line,before_controls||jsonb_build_object('batchId',batch));
 end loop;
 delete from journal_location_correction_private.write_context where transaction_key=txid_current()and backend_pid=pg_backend_pid()and journal_line_id=any(line_ids);
 perform public.record_system_event('SUBSIDIARY_LOCATION_COMPLETION','journal-line','Ubicaciones faltantes completadas.','EXITOSA',jsonb_build_object('batchId',batch,'subsidiaryId',p_sid,'locationId',p_location,'requestedBy',p_requested_by,'actor',actor,'reason',btrim(p_reason),'lineIds',line_ids,'openingBefore',plan->'opening','financialControls',before_controls,'lineCount',line_count,'openingCount',opening_count));
 return jsonb_build_object('success',true,'batchId',batch,'lines',line_count,'opening',opening_count,'locationId',p_location,'financialControlsUnchanged',true);
end$$;
revoke all on function journal_location_correction_private.complete_subsidiary_locations(bigint,bigint,text,text,bigint)from public,anon,authenticated,service_role;

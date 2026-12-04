create table reconciliation_private.reopen_events(
 event_id bigint generated always as identity primary key,
 reconciliation_id bigint not null references public.bank_reconciliation(reconciliation_id),
 reopened_at timestamptz not null default clock_timestamp(),
 reopened_by bigint not null,
 reason text not null check(length(btrim(reason)) between 10 and 1000),
 before_header jsonb not null,
 operation_txid bigint not null,
 completed boolean not null default false
);
revoke all on reconciliation_private.reopen_events from public,anon,authenticated;
DO $patch$
declare d text;needle text;
begin
 d:=pg_get_functiondef('reconciliation_private.protect_sources()'::regprocedure);
 needle:='if tg_table_name=''bank_reconciliation'' then';
 if (length(d)-length(replace(d,needle,'')))/length(needle)<>1 then raise exception 'Unexpected protection source';end if;
 d:=replace(d,needle,needle||$allow$
  if tg_op='UPDATE' and old.status='CERRADA' and new.status='ABIERTA'
   and new.closed_at is null and new.closed_by is null
   and (to_jsonb(new)-array['status','closed_at','closed_by'])=(to_jsonb(old)-array['status','closed_at','closed_by'])
   and exists(select 1 from reconciliation_private.reopen_events e
     where e.reconciliation_id=old.reconciliation_id and e.operation_txid=txid_current()
       and not e.completed and e.before_header=to_jsonb(old)) then return new;end if;
 $allow$);
 execute d;
end $patch$;
create function public.reopen_bank_reconciliation(p_bank_account_id bigint,p_cutoff date,p_reconciliation_id bigint,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare sid bigint;rec public.bank_reconciliation;event_key bigint;
begin
 sid:=reconciliation_private.access('banking:bank-reconciliations','edit');
 perform reconciliation_private.access('reports:accounting-reports','view');
 if p_reason is null or length(btrim(p_reason)) not between 10 and 1000 or p_cutoff is null or not isfinite(p_cutoff) then raise exception using errcode='22023',message='Indique fecha y motivo de reapertura (10 a 1000 caracteres).';end if;
 perform 1 from public.bank_account where bank_account_id=p_bank_account_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='La cuenta no pertenece a la empresa activa.';end if;
 select * into rec from public.bank_reconciliation where reconciliation_id=p_reconciliation_id and bank_account_id=p_bank_account_id and reconciliation_date=p_cutoff for update;
 if not found or rec.status<>'CERRADA' then raise exception using errcode='55000',message='La conciliacion cambio o ya no esta cerrada. Actualice el historial.';end if;
 if not exists(select 1 from public.fiscal_periods where fiscal_period_id=rec.fiscal_period_id and subsidiary_id=sid and not is_closed and not coalesce(gl_closed,false) and not is_inactive) then raise exception using errcode='55000',message='El periodo contable esta cerrado o inactivo.';end if;
 if exists(select 1 from public.bank_reconciliation where bank_account_id=p_bank_account_id and status='CERRADA' and reconciliation_date>p_cutoff)
 or exists(select 1 from public.quadratic_bank_reconciliations where bank_account_id=p_bank_account_id and status in('approved','closed') and (make_date(period_year,period_month,1)+interval '1 month'-interval '1 day')::date>=p_cutoff)
 then raise exception using errcode='55000',message='Hay un cierre posterior o una conciliacion cuadratica protegida. Revise esos cierres primero.';end if;
 insert into reconciliation_private.reopen_events(reconciliation_id,reopened_by,reason,before_header,operation_txid)
 values(rec.reconciliation_id,public.app_user_id(),btrim(p_reason),to_jsonb(rec),txid_current()) returning event_id into event_key;
 update public.bank_reconciliation set status='ABIERTA',closed_at=null,closed_by=null where reconciliation_id=rec.reconciliation_id;
 update reconciliation_private.reopen_events set completed=true where event_id=event_key;
 return jsonb_build_object('success',true,'reconciliationId',rec.reconciliation_id,'status','ABIERTA','eventId',event_key);
end $fn$;
revoke all on function public.reopen_bank_reconciliation(bigint,date,bigint,text) from public,anon;
grant execute on function public.reopen_bank_reconciliation(bigint,date,bigint,text) to authenticated;


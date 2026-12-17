set local lock_timeout='5s';
set local statement_timeout='60s';
create schema pending_cost_private;
revoke all on schema pending_cost_private from public,anon,authenticated,service_role;
create table pending_cost_private.reversals(
 id bigint generated always as identity primary key,
 subsidiary_id bigint not null references public.subsidiaries,
 source_journal_id bigint not null references public.journal,
 reversal_journal_id bigint not null unique references public.journal,
 request_id uuid not null,
 reversal_date date not null,
 amount numeric(24,6) not null check(amount>0),
 reason text not null check(length(btrim(reason)) between 5 and 2000),
 user_id bigint not null references public.users,
 role_id bigint not null references public.roles,
 created_at timestamptz not null default now(),
 unique(subsidiary_id,request_id)
);
alter table pending_cost_private.reversals enable row level security;
revoke all on pending_cost_private.reversals from public,anon,authenticated,service_role;
create index on pending_cost_private.reversals(source_journal_id,reversal_date);

create function pending_cost_private.access(reversing boolean default false) returns bigint
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=asset_posting_private.access('reports:accounting-reports','view');rid bigint:=public.app_active_role_id();
begin
 perform public.security_assert_role_access('reports:pending-cost-control','view');
 if reversing then
  perform public.security_assert_role_access('accounting:journals','edit');
  if not pending_invoice_private.can_reverse() or
   (exists(select 1 from journal_entry_private.reversal_role_types where role_id=rid)
    and not exists(select 1 from journal_entry_private.reversal_role_types where role_id=rid and abbreviation='ASI_COS'))
  then raise exception using errcode='42501',message='El rol activo no puede reversar costos pendientes.';end if;
 end if;
 return sid;
end $$;

create function pending_cost_private.can_reverse() returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin perform pending_cost_private.access(true);return true;
exception when insufficient_privilege then return false;end $$;

-- Posting data remains unchanged after the first controlled reversal.
create function pending_cost_private.protect_source() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare jid bigint;tid bigint;target_jid bigint;
begin
 if tg_table_name='journal' then
  jid:=old.journal_id;
  if tg_op='UPDATE' and old.journal_type=(select name from public.transaction_types where abbreviation='ASI_COS')
   and old.status='CONTABILIZADO' and new.status is distinct from old.status then
   raise exception using errcode='55000',message='Utilice Control de Costos Pendientes para reversar este asiento.';
  end if;
 elsif tg_table_name='journal_line' then
  jid:=case when tg_op='INSERT' then new.journal_id else old.journal_id end;
 elsif tg_table_name='transaction' then
  select journal_id into jid from public.journal where transaction_id=old.transaction_id;
 else
  tid:=case when tg_op='INSERT' then new.transaction_id else old.transaction_id end;
  select journal_id into jid from public.journal where transaction_id=tid;
 end if;
 if tg_table_name='journal_line' and tg_op='UPDATE' then
  perform 1 from public.journal where journal_id=new.journal_id and journal_type in('Costos Pendientes','Reversión de Costos Pendientes') for update;
  if exists(select 1 from pending_cost_private.reversals where source_journal_id=new.journal_id or reversal_journal_id=new.journal_id) then
   raise exception using errcode='55000',message='El asiento tiene reversiones de costos pendientes y conserva su historial.';
  end if;
 end if;
 if tg_table_name='gl_impact' and tg_op='UPDATE' then
  select journal_id into target_jid from public.journal where transaction_id=new.transaction_id;
  perform 1 from public.journal where journal_id=target_jid and journal_type in('Costos Pendientes','Reversión de Costos Pendientes') for update;
  if exists(select 1 from pending_cost_private.reversals where source_journal_id=target_jid or reversal_journal_id=target_jid)then
   raise exception using errcode='55000',message='El asiento tiene reversiones de costos pendientes y conserva su historial.';
  end if;
 end if;
 if not exists(select 1 from public.journal where journal_id=jid and journal_type in('Costos Pendientes','Reversión de Costos Pendientes'))
  and not exists(select 1 from pending_cost_private.reversals where source_journal_id=jid or reversal_journal_id=jid)then
  if tg_op='DELETE' then return old;else return new;end if;
 end if;
 perform 1 from public.journal where journal_id=jid for update;
 if exists(select 1 from pending_cost_private.reversals where source_journal_id=jid or reversal_journal_id=jid) then
  raise exception using errcode='55000',message='El asiento tiene reversiones de costos pendientes y conserva su historial.';
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $$;
create trigger pending_cost_protect before update or delete on public.journal for each row execute function pending_cost_private.protect_source();
create trigger pending_cost_protect before insert or update or delete on public.journal_line for each row execute function pending_cost_private.protect_source();
create trigger pending_cost_protect before insert or update or delete on public.gl_impact for each row execute function pending_cost_private.protect_source();
create trigger pending_cost_protect before update or delete on public."transaction" for each row execute function pending_cost_private.protect_source();

-- Cumulative rounding makes repeated partial reversals telescope exactly to the source.
create function pending_cost_private.plan(jid bigint,previous_amount numeric,next_amount numeric) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare initial numeric;credit_total numeric;old_ratio numeric;new_ratio numeric;result jsonb;
begin
 select sum(debit),sum(credit) into initial,credit_total from public.journal_line where journal_id=jid;
 if not asset_posting_private.finite(initial) or initial<=0 or initial<>credit_total then raise exception using errcode='55000',message='El asiento de origen no está equilibrado.';end if;
 if exists(select 1 from public.gl_impact g join public.journal j on j.transaction_id=g.transaction_id where j.journal_id=jid and
  (not asset_posting_private.finite(g.debit_amount)or not asset_posting_private.finite(g.credit_amount)or g.debit_amount<0 or g.credit_amount<0))then
  raise exception using errcode='55000',message='El mayor de origen contiene importes inválidos.';
 end if;
 if previous_amount<0 or next_amount<=0 or previous_amount+next_amount>initial then raise exception using errcode='22023',message='El monto supera el saldo disponible.';end if;
 old_ratio:=previous_amount/initial;new_ratio:=(previous_amount+next_amount)/initial;
 with cumulative as (
  select l.*,sum(debit)over(order by journal_line_id) cd,sum(credit)over(order by journal_line_id) cc
  from public.journal_line l where journal_id=jid
 ), amounts as (
  select l.*,round(cd*new_ratio,6)-round((cd-debit)*new_ratio,6)-round(cd*old_ratio,6)+round((cd-debit)*old_ratio,6) rd,
   round(cc*new_ratio,6)-round((cc-credit)*new_ratio,6)-round(cc*old_ratio,6)+round((cc-credit)*old_ratio,6) rc
  from cumulative l
 ) select jsonb_build_object('initial',initial,'lines',coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object('reverseDebit',rc,'reverseCredit',rd) order by journal_line_id),'[]'::jsonb)) into result from amounts a;
 with cumulative as (
  select g.*,sum(debit_amount)over(partition by accounting_book_id order by gl_impact_id) cd,
   sum(credit_amount)over(partition by accounting_book_id order by gl_impact_id) cc,
   sum(coalesce(debit_fx,0))over(partition by accounting_book_id order by gl_impact_id) fd,
   sum(coalesce(credit_fx,0))over(partition by accounting_book_id order by gl_impact_id) fc
  from public.gl_impact g join public.journal j on j.transaction_id=g.transaction_id where j.journal_id=jid
 ), amounts as (
  select g.*,round(cd*new_ratio,6)-round((cd-debit_amount)*new_ratio,6)-round(cd*old_ratio,6)+round((cd-debit_amount)*old_ratio,6) rd,
   round(cc*new_ratio,6)-round((cc-credit_amount)*new_ratio,6)-round(cc*old_ratio,6)+round((cc-credit_amount)*old_ratio,6) rc,
   round(fd*new_ratio,6)-round((fd-coalesce(debit_fx,0))*new_ratio,6)-round(fd*old_ratio,6)+round((fd-coalesce(debit_fx,0))*old_ratio,6) rfd,
   round(fc*new_ratio,6)-round((fc-coalesce(credit_fx,0))*new_ratio,6)-round(fc*old_ratio,6)+round((fc-coalesce(credit_fx,0))*old_ratio,6) rfc
  from cumulative g
 ) select result||jsonb_build_object('gl',coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object('reverseDebit',rc,'reverseCredit',rd,'reverseDebitFx',rfc,'reverseCreditFx',rfd)order by gl_impact_id),'[]'::jsonb)) into result from amounts a;
 if jsonb_array_length(result->'gl')=0 then raise exception using errcode='55000',message='El asiento no tiene impacto en el mayor.';end if;
 if exists(select 1 from jsonb_array_elements(result->'gl') x group by x->>'accounting_book_id'
  having sum((x->>'reverseDebit')::numeric)<>sum((x->>'reverseCredit')::numeric)) then
  raise exception using errcode='55000',message='El mayor del asiento de origen no está equilibrado.';
 end if;
 return result;
end $$;

create function public.pending_cost_control_options() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_cost_private.access();
begin return jsonb_build_object('company',(select jsonb_build_object('id',s.subsidiary_id,'name',s.name,'currency',c.currency_code)from public.subsidiaries s join public.currencies c using(currency_id)where s.subsidiary_id=sid),
 'canReverse',pending_cost_private.can_reverse(),'today',current_date,
 'costCenters',coalesce((select jsonb_agg(jsonb_build_object('id',c.cost_center_id,'name',c.name)order by c.name)from public.cost_centers c where c.subsidiary_id=sid and not coalesce(c.is_inactive,false)),'[]'::jsonb));end $$;

create function public.run_pending_cost_control_report(p_filters jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_cost_private.access();df date:=coalesce(nullif(p_filters->>'dateFrom','')::date,date_trunc('year',current_date)::date);dt date:=coalesce(nullif(p_filters->>'dateTo','')::date,current_date);result jsonb;
begin
 if df>dt or dt-df>36600 then raise exception using errcode='22023',message='Revise las fechas del informe.';end if;
 if nullif(p_filters->>'subsidiaryId','') is not null and (p_filters->>'subsidiaryId')::bigint<>sid then raise exception using errcode='42501',message='Active la subsidiaria que desea consultar.';end if;
 with sources as(
  select j.*,c.currency_code,lc.currency_code local_currency_code,
   coalesce((select sum(l.debit)from public.journal_line l where l.journal_id=j.journal_id),0) initial,
   coalesce((select sum(r.amount)from pending_cost_private.reversals r where r.source_journal_id=j.journal_id and r.reversal_date<=dt),0) reversed,
   coalesce((select string_agg(distinct coalesce(cu.company_name,su.company_name,concat_ws(' ',e.first_name,e.last_name)),', ')from public.journal_line l left join public.customers cu using(customer_id)left join public.suppliers su using(supplier_id)left join public.employees e using(employee_id)where l.journal_id=j.journal_id),'Sin tercero asignado') party,
   coalesce((select string_agg(distinct cc.name,', ')from public.journal_line l join public.cost_centers cc using(cost_center_id)where l.journal_id=j.journal_id),'Sin asignar') cost_centers
  from public.journal j join public.transaction_types t on t.name=j.journal_type and t.abbreviation='ASI_COS'
  join public.currencies c on c.currency_id=j.currency_id join public.subsidiaries s on s.subsidiary_id=j.subsidiary_id join public.currencies lc on lc.currency_id=s.currency_id
  where j.subsidiary_id=sid and j.status='CONTABILIZADO' and j.reversed_from_journal_id is null and j.journal_date between df and dt
   and(nullif(p_filters->>'costCenterId','')is null or exists(select 1 from public.journal_line l where l.journal_id=j.journal_id and l.cost_center_id=(p_filters->>'costCenterId')::bigint))
 ), rows as(
  select s.*,initial-reversed balance,case when reversed=0 then 'PENDIENTE'when reversed>=initial then 'REVERSADO_TOTAL'else 'REVERSADO_PARCIAL'end state,
   case when extract(year from journal_date)<extract(year from dt)then 'ANTERIOR'else 'ACTUAL'end period_type
  from sources s
 ) select jsonb_build_object('companyId',sid,'dateFrom',df,'dateTo',dt,'canReverse',pending_cost_private.can_reverse(),
 'rows',coalesce(jsonb_agg(jsonb_build_object('journalId',s.journal_id,'number',s.journal_number,'date',s.journal_date,'note',s.memo,'party',s.party,'costCenters',s.cost_centers,
 'currency',s.currency_code,'localCurrency',s.local_currency_code,'rate',s.exchange_rate,'initial',s.initial,'reversed',s.reversed,'balance',s.balance,'state',s.state,'periodType',s.period_type,
 'reversals',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'journalId',r.reversal_journal_id,'number',j.journal_number,'date',r.reversal_date,'amount',r.amount,'reason',r.reason,'user',concat_ws(' ',u.first_name,u.last_name),'role',ro.role_name)order by r.reversal_date,r.id)
 from pending_cost_private.reversals r join public.journal j on j.journal_id=r.reversal_journal_id join public.users u on u.user_id=r.user_id join public.roles ro on ro.role_id=r.role_id where r.source_journal_id=s.journal_id and r.reversal_date<=dt),'[]'::jsonb))order by s.journal_date,s.journal_id),'[]'::jsonb))into result
 from rows s where nullif(p_filters->>'periodType','')is null or period_type=p_filters->>'periodType';
 return result;
end $$;

create function public.pending_cost_reversal_options(p_journal_id bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_cost_private.access(true);src public.journal;initial numeric;reversed numeric;
begin
 select j.* into src from public.journal j join public.transaction_types t on t.name=j.journal_type and t.abbreviation='ASI_COS'
 where j.journal_id=p_journal_id and j.subsidiary_id=sid and j.status='CONTABILIZADO' and j.reversed_from_journal_id is null;
 if not found then raise exception using errcode='42501',message='Costo pendiente no disponible en la subsidiaria activa.';end if;
 select sum(debit)into initial from public.journal_line where journal_id=src.journal_id;
 select coalesce(sum(amount),0)into reversed from pending_cost_private.reversals where source_journal_id=src.journal_id;
 return jsonb_build_object('journalId',src.journal_id,'number',src.journal_number,'date',src.journal_date,'currency',(select currency_code from public.currencies where currency_id=src.currency_id),'rate',src.exchange_rate,'initial',initial,'reversed',reversed,'balance',initial-reversed,'today',current_date);
end $$;

create function public.reverse_pending_cost_journal(p_journal_id bigint,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_cost_private.access(true);src public.journal;prior pending_cost_private.reversals;d date;amount numeric;reason text;request_key uuid;
 reversed numeric;initial numeric;period_key bigint;type_key bigint;status_key bigint;number text;tid bigint;jid bigint;planned jsonb;l jsonb;g jsonb;result jsonb;
 previous_sync text:=current_setting('nexo.defer_journal_gl_sync',true);
begin
 if jsonb_typeof(p_payload)is distinct from 'object' then raise exception using errcode='22023',message='Datos de reversión inválidos.';end if;
 d:=nullif(p_payload->>'reversalDate','')::date;amount:=nullif(p_payload->>'amount','')::numeric;reason:=btrim(p_payload->>'reason');request_key:=(p_payload->>'requestId')::uuid;
 if d is null or d>current_date or amount is null or not asset_posting_private.finite(amount) or amount<=0 or amount<>round(amount,6) or reason is null or length(reason)not between 5 and 2000 or request_key is null then
  raise exception using errcode='22023',message='Indique fecha, monto positivo con hasta seis decimales y motivo de al menos cinco caracteres.';end if;
 perform pg_advisory_xact_lock(hashtextextended('pending-cost-request:'||sid||':'||request_key,0));
 select j.* into src from public.journal j join public.transaction_types t on t.name=j.journal_type and t.abbreviation='ASI_COS'
 where j.journal_id=p_journal_id and j.subsidiary_id=sid and j.status='CONTABILIZADO' and j.reversed_from_journal_id is null for update of j;
 if not found then raise exception using errcode='42501',message='Costo pendiente no disponible en la subsidiaria activa.';end if;
 select * into prior from pending_cost_private.reversals where subsidiary_id=sid and request_id=request_key;
 if found then
  if prior.source_journal_id<>p_journal_id or prior.amount<>amount or prior.reversal_date<>d or prior.reason<>reason or prior.user_id<>public.app_user_id() then raise exception using errcode='55000',message='La solicitud de reversión cambió. Vuelva a consultar el saldo.';end if;
  return jsonb_build_object('journalId',prior.reversal_journal_id,'number',(select journal_number from public.journal where journal_id=prior.reversal_journal_id),'alreadyProcessed',true);
 end if;
 if d<src.journal_date then raise exception using errcode='22023',message='La fecha de reversión no puede preceder al asiento original.';end if;
 select fiscal_period_id into period_key from public.fiscal_periods where subsidiary_id=sid and d between start_date and end_date and not coalesce(is_closed,false)and not coalesce(gl_closed,false)and not coalesce(is_inactive,false) order by start_date desc limit 1 for share;
 if period_key is null then raise exception using errcode='55000',message='La fecha de reversión requiere un período contable abierto.';end if;
 select coalesce(sum(r.amount),0) into reversed from pending_cost_private.reversals r where source_journal_id=p_journal_id;
 if exists(select 1 from pending_cost_private.reversals r where source_journal_id=p_journal_id and reversal_date>d) then raise exception using errcode='22023',message='La fecha no puede preceder a una reversión ya registrada.';end if;
 planned:=pending_cost_private.plan(p_journal_id,reversed,amount);initial:=(planned->>'initial')::numeric;
 if not asset_posting_private.finite(src.exchange_rate)or src.exchange_rate<=0 then raise exception using errcode='55000',message='Revise la tasa histórica del asiento.';end if;
 select transaction_type_id into type_key from public.transaction_types where abbreviation='ASI_REV_COS';
 select status_id into status_key from public."transaction" where transaction_id=src.transaction_id;
 number:=public.next_transaction_number(type_key,sid);
 insert into public."transaction"(tran_number,tran_date,transaction_type_id,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount,status_id)
 values(number,d,type_key,sid,src.currency_id,src.exchange_rate,period_key,amount,status_key)returning transaction_id into tid;
 perform set_config('nexo.defer_journal_gl_sync','on',true);
 insert into public.journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,memo,journal_type,total_debit,total_credit,status,created_by,reversed_from_journal_id)
 values(number,d,tid,sid,src.currency_id,period_key,src.exchange_rate,'Reversión de '||src.journal_number||': '||reason,'Reversión de Costos Pendientes',amount,amount,'CONTABILIZADO',public.app_user_id(),src.journal_id)returning journal_id into jid;
 for l in select value from jsonb_array_elements(planned->'lines')loop
  if (l->>'reverseDebit')::numeric=0 and(l->>'reverseCredit')::numeric=0 then continue;end if;
  insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,department_id,class_id,location_id,tax_code_id,tax_rate,gross_amount,note,entity_type,customer_id,supplier_id,employee_id,cost_center_id,financial_creditor_id,related_company_id,original_currency_id,historical_exchange_rate)
  values(jid,(l->>'account_id')::bigint,(l->>'reverseDebit')::numeric,(l->>'reverseCredit')::numeric,
   round(coalesce((l->>'credit_fx')::numeric,0)*(reversed+amount)/initial,6)-round(coalesce((l->>'credit_fx')::numeric,0)*reversed/initial,6),
   round(coalesce((l->>'debit_fx')::numeric,0)*(reversed+amount)/initial,6)-round(coalesce((l->>'debit_fx')::numeric,0)*reversed/initial,6),
   (l->>'department_id')::bigint,(l->>'class_id')::bigint,(l->>'location_id')::bigint,(l->>'tax_code_id')::bigint,(l->>'tax_rate')::numeric,
   greatest((l->>'reverseDebit')::numeric,(l->>'reverseCredit')::numeric),'Reversión: '||coalesce(l->>'note',''),l->>'entity_type',(l->>'customer_id')::bigint,(l->>'supplier_id')::bigint,(l->>'employee_id')::bigint,(l->>'cost_center_id')::bigint,(l->>'financial_creditor_id')::bigint,(l->>'related_company_id')::bigint,(l->>'original_currency_id')::bigint,(l->>'historical_exchange_rate')::numeric);
 end loop;
 -- Reverse the actual ledger, including its historical currencies and tax accounts, exactly once.
 for g in select value from jsonb_array_elements(planned->'gl')loop
  insert into public.gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id)
  values(tid,(g->>'account_id')::bigint,sid,period_key,(g->>'accounting_book_id')::bigint,(g->>'reverseDebit')::numeric,(g->>'reverseCredit')::numeric,(g->>'reverseDebitFx')::numeric,(g->>'reverseCreditFx')::numeric,d,(g->>'original_currency_id')::bigint);
 end loop;
 if (select sum(debit)-sum(credit)from public.journal_line where journal_id=jid)<>0
  or exists(select 1 from public.gl_impact where transaction_id=tid group by accounting_book_id having sum(debit_amount)<>sum(credit_amount))then
  raise exception using errcode='55000',message='La reversión no quedó equilibrada.';
 end if;
 insert into pending_cost_private.reversals(subsidiary_id,source_journal_id,reversal_journal_id,request_id,reversal_date,amount,reason,user_id,role_id)
 values(sid,p_journal_id,jid,request_key,d,amount,reason,public.app_user_id(),public.app_active_role_id());
 perform set_config('nexo.defer_journal_gl_sync',coalesce(previous_sync,''),true);
 return jsonb_build_object('journalId',jid,'number',number,'amount',amount,'remaining',initial-reversed-amount,'alreadyProcessed',false);
exception when others then perform set_config('nexo.defer_journal_gl_sync',coalesce(previous_sync,''),true);raise;
end $$;

-- Separate numbering and classification for the reversal, without changing manual ASI_COS numbering.
lock table public.transaction_types,public.number_sequences in access exclusive mode;
alter table public.transaction_types disable trigger transaction_type_boundary_guard;
insert into public.transaction_types(code,abbreviation,name,module_category,description)
select 'TT-'||lpad((coalesce(max(substring(code from '[0-9]+$')::bigint),0)+1)::text,8,'0'),'ASI_REV_COS','Reversión de Costos Pendientes','Contabilidad','Reversión parcial o total desde Control de Costos Pendientes.'from public.transaction_types;
alter table public.transaction_types enable trigger transaction_type_boundary_guard;
alter table public.number_sequences disable trigger sequence_boundary_guard;
insert into public.number_sequences(scope_type,transaction_type_id,subsidiary_id,prefix,current_number,padding_length,allow_manual_update)
select 'Transacción',t.transaction_type_id,s.subsidiary_id,'ASI_REV_COS-',0,8,false from public.transaction_types t cross join public.subsidiaries s where t.abbreviation='ASI_REV_COS';
alter table public.number_sequences enable trigger sequence_boundary_guard;
do $patch$declare d text;needle text:=$old$when 'Costos Pendientes' then 'ASI_COS'$old$;begin
 d:=pg_get_functiondef('public.sync_journal_transaction()'::regprocedure);
 if position(needle in d)=0 then raise exception 'Unexpected journal transaction mapping';end if;
 execute replace(d,needle,needle||$new$
 when 'Reversión de Costos Pendientes' then 'ASI_REV_COS'$new$);
end $patch$;

insert into public.role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)
select role_id,'reports:pending-cost-control',true,false,false,false from public.role_access_matrix where resource_key='reports:pending-invoice-control'and can_view
on conflict(role_id,resource_key)do nothing;
do $acl$declare f regprocedure;begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='pending_cost_private'loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f);end loop;
 foreach f in array array['public.pending_cost_control_options()'::regprocedure,'public.run_pending_cost_control_report(jsonb)'::regprocedure,'public.pending_cost_reversal_options(bigint)'::regprocedure,'public.reverse_pending_cost_journal(bigint,jsonb)'::regprocedure]loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f);execute format('grant execute on function %s to authenticated',f);end loop;
end $acl$;
notify pgrst,'reload schema';

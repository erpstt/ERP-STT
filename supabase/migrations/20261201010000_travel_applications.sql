-- Non-bank supplier settlements. Original supplier-payment permissions apply.
create table public.travel_application(
 id bigint generated always as identity primary key,request_id uuid not null unique,
 subsidiary_id bigint not null references public.subsidiaries,application_date date not null,
 account_id bigint not null references public.chart_accounts,currency_id bigint not null references public.currencies,
 department_id bigint not null references public.departments,cost_center_id bigint references public.cost_centers,
 request_payload jsonb not null,invoice_type text,created_at timestamptz not null default now(),created_by bigint not null references public.users(user_id)
);
alter table public.travel_application enable row level security;
revoke all on public.travel_application from public,anon,authenticated,service_role;
alter table public.supplier_payment add column travel_application_id bigint references public.travel_application;
alter table public.supplier_payment alter column bank_account_id drop not null;
alter table public.supplier_payment add constraint supplier_payment_counterparty_required check(
 (travel_application_id is null and bank_account_id is not null) or
 (travel_application_id is not null and bank_account_id is null));

create function supplier_payment_private.travel_accounts(sid bigint) returns setof bigint
language sql stable set search_path=pg_catalog,public,pg_temp as $$
 with recursive groups as(select group_id from public.account_group where group_code='110'
 union select g.group_id from public.account_group g join groups p on g.parent_id=p.group_id)
 select a.account_id from public.chart_accounts a join groups g on g.group_id=a.account_group_id
 where a.category='Activo' and a.level=4 and a.accepts_entries and not a.is_inactive
 and exists(select 1 from public.account_subsidiaries x where x.account_id=a.account_id and x.subsidiary_id=sid and x.is_active)
$$;

create function public.travel_application_options() returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=supplier_payment_private.access('view');begin
 return jsonb_build_object('canCreate',asset_posting_private.allowed('purchasing:supplier-payments','create'),
 'company',(select name from public.subsidiaries where subsidiary_id=sid),
 'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.account_id,'name',a.account_number||' · '||a.account_name)order by a.account_number)from public.chart_accounts a where a.account_id in(select supplier_payment_private.travel_accounts(sid))),'[]'),
 'currencies',coalesce((select jsonb_agg(jsonb_build_object('id',c.currency_id,'name',c.currency_code))from public.currencies c where exists(select 1 from public.supplier_invoice i where i.currency_id=c.currency_id and i.subsidiary_id=sid)),'[]'),
 'invoiceTypes',coalesce((select jsonb_agg(v)from(select distinct invoice_type v from public.supplier_invoice where subsidiary_id=sid)t),'[]'),
 'departments',coalesce((select jsonb_agg(jsonb_build_object('id',d.department_id,'name',d.name)order by d.name)from public.departments d where not d.is_inactive and(d.subsidiary_id=sid or exists(select 1 from public.department_subsidiaries ds where ds.department_id=d.department_id and ds.subsidiary_id=sid))),'[]'),
 'costCenters',coalesce((select jsonb_agg(jsonb_build_object('id',c.cost_center_id,'name',c.name,'departmentId',c.department_id)order by c.name)from public.cost_centers c where c.subsidiary_id=sid and not c.is_inactive),'[]'));
end$$;

create function public.travel_application_invoices(p jsonb) returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=supplier_payment_private.access('view');dep bigint:=nullif(p->>'department_id','')::bigint;cc bigint:=nullif(p->>'cost_center_id','')::bigint;begin
 if nullif(p->>'currency_id','') is null then raise exception using errcode='22023',message='Seleccione una moneda.';end if;
 if cc is not null and dep is null then raise exception using errcode='22023',message='Seleccione el departamento del centro de costos.';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',i.invoice_id,'number',i.invoice_number,'supplier',s.company_name,'date',i.invoice_date,'dueDate',i.due_date,'balance',supplier_payment_private.available(i.invoice_id,null))order by i.due_date,i.invoice_id)
 from public.supplier_invoice i join public.suppliers s using(supplier_id)
 where i.subsidiary_id=sid and i.currency_id=(p->>'currency_id')::bigint
 and(nullif(p->>'invoice_type','')is null or i.invoice_type=p->>'invoice_type')
 and(dep is null or exists(select 1 from public.supplier_invoice_line l where l.invoice_id=i.invoice_id and l.department_id=dep and(cc is null or l.cost_center_id=cc)))
 and supplier_payment_private.available(i.invoice_id,null)>0
 and exists(select 1 from public.journal j where j.journal_id=i.journal_id and j.status='CONTABILIZADO')
 and not exists(select 1 from public.journal j where j.reversed_from_journal_id=i.journal_id)
 and not exists(select 1 from public.solicitudes_pago_lineas l join public.solicitudes_pago r on r.id=l.id_solicitud where l.id_factura_proveedor=i.invoice_id and r.estado in('PENDIENTE_APROBACION','APROBADO'))),'[]');
end$$;

create function public.save_travel_application(p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=supplier_payment_private.access('create');aid bigint;existing public.travel_application;item jsonb;i public.supplier_invoice;
 dep bigint:=nullif(p->>'department_id','')::bigint;cc bigint:=nullif(p->>'cost_center_id','')::bigint;
 d date:=(p->>'date')::date;currency bigint:=(p->>'currency_id')::bigint;counter bigint:=(p->>'account_id')::bigint;
 book_id bigint;period_id bigint;tt bigint;st bigint;tid bigint;jid bigint;pid bigint;num text;amount numeric;rate numeric;basis jsonb;
 local_amount numeric;paid numeric;native numeric;net numeric;wh numeric;prior numeric;w record;payids jsonb:='[]';
begin
 if jsonb_typeof(p)is distinct from'object' or pg_column_size(p)>64000 or jsonb_typeof(p->'applications')is distinct from'array' or jsonb_array_length(p->'applications')not between 1 and 200 then raise exception using errcode='22023',message='Seleccione entre 1 y 200 facturas.';end if;
 perform pg_advisory_xact_lock(hashtextextended('travel:'||sid||':'||(p->>'request_id'),0));
 select * into existing from public.travel_application where request_id=(p->>'request_id')::uuid;
 if found then
  if existing.subsidiary_id<>sid or existing.created_by<>public.app_user_id()then raise exception using errcode='42501',message='Aplicación no disponible.';end if;
  if existing.request_payload is distinct from p then raise exception using errcode='55000',message='El identificador ya corresponde a otra aplicaci?n. Consulte nuevamente.';end if;
  return jsonb_build_object('id',existing.id,'alreadySaved',true);
 end if;
 if p->>'request_id' is null then raise exception using errcode='22023',message='Falta el identificador de la aplicaci?n.';end if;
 if d is null or currency is null or counter is null or counter not in(select supplier_payment_private.travel_accounts(sid))then raise exception using errcode='22023',message='Indique fecha, moneda y una cuenta de activo corriente habilitada.';end if;
 if cc is not null and dep is null then raise exception using errcode='22023',message='Seleccione el departamento del centro de costos.';end if;
 if dep is null then
  dep:=public.administrative_financial_department_id(sid);
 end if;
 if dep is null or not exists(select 1 from public.departments x where x.department_id=dep and not x.is_inactive and(x.subsidiary_id=sid or exists(select 1 from public.department_subsidiaries ds where ds.department_id=x.department_id and ds.subsidiary_id=sid)))then raise exception using errcode='22023',message='Configure un departamento ADMINISTRATIVO activo para la empresa o seleccione un departamento.';end if;
 if cc is not null and not exists(select 1 from public.cost_centers c where c.cost_center_id=cc and c.subsidiary_id=sid and c.department_id=dep and not c.is_inactive)then raise exception using errcode='22023',message='El centro de costos no corresponde al departamento.';end if;
 select fiscal_period_id into period_id from public.fiscal_periods where subsidiary_id=sid and d between start_date and end_date and not is_closed order by fiscal_period_id limit 1;
 perform supplier_invoice_private.period(period_id,d);
 if period_id is null then raise exception using errcode='22023',message='La fecha requiere un período contable abierto.';end if;
 if(select count(*)<>count(distinct (x->>'invoice_id')::bigint)from jsonb_array_elements(p->'applications')x)then raise exception using errcode='22023',message='No repita facturas.';end if;
 -- Same lock order as supplier settlements: transaction, journal, invoice.
 for i in select x.* from public.supplier_invoice x where x.invoice_id in(select(v->>'invoice_id')::bigint from jsonb_array_elements(p->'applications')v)order by invoice_id loop
  perform 1 from public."transaction" where transaction_id=i.transaction_id for update;perform 1 from public.journal where journal_id=i.journal_id for update;perform 1 from public.supplier_invoice where invoice_id=i.invoice_id for update;
 end loop;
 insert into public.travel_application(request_id,subsidiary_id,application_date,account_id,currency_id,department_id,cost_center_id,request_payload,invoice_type,created_by)
 values((p->>'request_id')::uuid,sid,d,counter,currency,dep,cc,p,nullif(p->>'invoice_type',''),public.app_user_id())returning id into aid;
 select transaction_type_id into tt from public.transaction_types where abbreviation='PAG_PRO';select status_id into st from public.status where code='APROBADO'limit 1;
 for item in select value from jsonb_array_elements(p->'applications')order by(value->>'invoice_id')::bigint loop
  amount:=(item->>'amount')::numeric;
  if not asset_posting_private.finite(amount)or amount<=0 or round(amount,6)<>amount then raise exception using errcode='22023',message='Ingrese un importe positivo de hasta seis decimales.';end if;
  select * into i from public.supplier_invoice where invoice_id=(item->>'invoice_id')::bigint and subsidiary_id=sid and currency_id=currency;
  if not found or d<i.invoice_date or(nullif(p->>'invoice_type','')is not null and i.invoice_type<>p->>'invoice_type')then raise exception using errcode='22023',message='La factura no coincide con la empresa, moneda, fecha o tipo seleccionado.';end if;
  if nullif(p->>'department_id','')is not null and not exists(select 1 from public.supplier_invoice_line l where l.invoice_id=i.invoice_id and l.department_id=dep and(cc is null or l.cost_center_id=cc))then raise exception using errcode='22023',message='La factura no coincide con el departamento y centro de costos.';end if;
  if exists(select 1 from public.solicitudes_pago_lineas l join public.solicitudes_pago r on r.id=l.id_solicitud where l.id_factura_proveedor=i.invoice_id and r.estado in('PENDIENTE_APROBACION','APROBADO'))then raise exception using errcode='55000',message='Factura reservada por Tesorería.';end if;
  if amount>supplier_payment_private.available(i.invoice_id,null)then raise exception using errcode='55000',message='El importe supera el saldo pendiente. Consulte las facturas nuevamente.';end if;
  if exists(select 1 from public.supplier_payment_application a where a.invoice_id=i.invoice_id and a.application_date>d)then raise exception using errcode='55000',message='La fecha debe ser igual o posterior a las aplicaciones existentes.';end if;
  perform public.ensure_supplier_invoice_payable_account(i.invoice_id);
  basis:=supplier_payment_private.invoice_basis(i.invoice_id,null);perform asset_posting_private.account((basis->>'account')::bigint);rate:=(basis->>'rate')::numeric;native:=(basis->>'native')::numeric;
  if counter=(basis->>'account')::bigint then raise exception using errcode='22023',message='La contrapartida debe ser distinta de la cuenta por pagar.';end if;
  select coalesce(sum(a.amount),0)into paid from public.supplier_payment_application a where a.invoice_id=i.invoice_id;
  local_amount:=(case when paid+amount=native then(basis->>'local')::numeric else round((paid+amount)*rate,6)end)-round(paid*rate,6);
  if local_amount<=0 then raise exception using errcode='55000',message='La aplicación no tiene un valor contable positivo.';end if;
  num:=public.next_transaction_number(tt,sid);
  insert into public."transaction"(tran_number,tran_date,transaction_type_id,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount,status_id,supplier_id)
  values(num,d,tt,sid,currency,rate,period_id,amount,st,i.supplier_id)returning transaction_id into tid;
  insert into public.journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,memo,journal_type,total_debit,total_credit,status)
  values(num,d,tid,sid,currency,period_id,rate,'Aplicación de viáticos #'||aid,'PAGO_PROVEEDOR',amount,amount,'CONTABILIZADO')returning journal_id into jid;
  insert into public.supplier_payment(payment_number,transaction_id,supplier_id,bank_account_id,payment_date,amount_paid,memo,journal_id,currency_id,exchange_rate,fiscal_period_id,status,created_by,travel_application_id)
  values(num,tid,i.supplier_id,null,d,amount,'Aplicación de viáticos #'||aid,jid,currency,rate,period_id,'CONTABILIZADO',public.app_user_id(),aid)returning payment_id into pid;
  insert into public.supplier_payment_application(payment_id,invoice_id,amount,application_date)values(pid,i.invoice_id,amount,d);
  insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,department_id,cost_center_id,note,entity_type,supplier_id,original_currency_id,historical_exchange_rate)
  values(jid,(basis->>'account')::bigint,amount,0,local_amount,0,dep,cc,'Aplicación de viáticos','Proveedor',i.supplier_id,currency,rate);
  net:=amount;
  for w in select * from public.supplier_invoice_withholding where invoice_id=i.invoice_id and application_moment='Al aplicar el pago' loop
   if not asset_posting_private.finite(w.withholding_amount)or w.withholding_amount<0 or not asset_posting_private.finite(w.rate_percentage)or w.rate_percentage not between 0 and 100 then raise exception using errcode='55000',message='Revise la configuraci?n hist?rica de las retenciones.';end if;
   select coalesce(sum(withholding_amount),0)into prior from public.supplier_payment_withholding where invoice_withholding_id=w.invoice_withholding_id;
   wh:=greatest(0,case when paid+amount>=i.payable_amount-.000001 then w.withholding_amount-prior else least(w.withholding_amount-prior,round(w.withholding_amount*amount/nullif(i.payable_amount,0),6))end);
   if wh>0 then
    perform asset_posting_private.account(w.liability_account_id);
    insert into public.supplier_payment_withholding(payment_id,invoice_id,invoice_withholding_id,tax_code_id,liability_account_id,base_applied,withholding_amount)values(pid,i.invoice_id,w.invoice_withholding_id,w.tax_code_id,w.liability_account_id,amount,wh);
    insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,department_id,cost_center_id,tax_code_id,tax_rate,gross_amount,note,entity_type,supplier_id)values(jid,w.liability_account_id,0,wh,0,round(wh*rate,6),dep,cc,w.tax_code_id,w.rate_percentage,w.base_amount,'Retención aplicada durante el pago','Proveedor',i.supplier_id);
    net:=net-wh;
   end if;
  end loop;
  if net<0 then raise exception using errcode='55000',message='Las retenciones superan la aplicación.';end if;
  if net>0 then
  insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,department_id,cost_center_id,note,entity_type,supplier_id,original_currency_id,historical_exchange_rate)
  values(jid,counter,0,net,0,local_amount-coalesce((select sum(credit_fx)from public.journal_line where journal_id=jid),0),dep,cc,'Contrapartida de viáticos','Proveedor',i.supplier_id,currency,rate);
  elsif local_amount<>coalesce((select sum(credit_fx)from public.journal_line where journal_id=jid),0)then raise exception using errcode='55000',message='Revise la precisi?n de las retenciones antes de aplicar.';end if;
  update public.supplier_payment set amount_paid=net where payment_id=pid;
  perform public.sync_journal_gl_impacts(jid);
  select accounting_book_id into book_id from public.accounting_books where subsidiary_id=sid and is_active order by is_primary desc,accounting_book_id limit 1;
  if book_id is null then raise exception using errcode='55000',message='Configure un libro contable activo.';end if;
  delete from public.gl_impact where transaction_id=tid;
  insert into public.gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id)
  select tid,l.account_id,sid,period_id,book_id,l.debit_fx,l.credit_fx,l.debit,l.credit,d,currency from public.journal_line l where l.journal_id=jid;

  if exists(select 1 from public.gl_impact where transaction_id=tid group by transaction_id having sum(debit_amount)<>sum(credit_amount))then raise exception using errcode='55000',message='La aplicación no produce un asiento balanceado.';end if;
  payids:=payids||to_jsonb(pid);
 end loop;
 return jsonb_build_object('id',aid,'payments',payids,'departmentId',dep,'costCenterId',cc);
end$$;
revoke all on function supplier_payment_private.travel_accounts(bigint),public.travel_application_options(),public.travel_application_invoices(jsonb),public.save_travel_application(jsonb)from public,anon,authenticated,service_role;
grant execute on function public.travel_application_options(),public.travel_application_invoices(jsonb),public.save_travel_application(jsonb)to authenticated;
notify pgrst,'reload schema';

-- These settlements are internal applications and do not enqueue bank-payment notices.
do $guard$ declare definition text;begin
 if to_regprocedure('public.payment_email_enqueue(bigint)')is not null then
  select pg_get_functiondef('public.payment_email_enqueue(bigint)'::regprocedure)into definition;
  if position('if p_id is null then return; end if;' in definition)=0 then raise exception 'Payment email guard changed';end if;
  execute replace(definition,'if p_id is null then return; end if;','if p_id is null or exists(select 1 from public.supplier_payment where payment_id=p_id and travel_application_id is not null)then return;end if;');
 end if;
end $guard$;

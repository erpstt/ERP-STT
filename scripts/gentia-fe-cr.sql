create schema gentia_fe_cr;
revoke all on schema gentia_fe_cr from public, anon, authenticated;

create table gentia_fe_cr.profiles (
  subsidiary_id bigint not null references public.subsidiaries,
  kind text not null check (kind in ('company','customer','supplier','product','tax')),
  entity_id bigint not null,
  data jsonb not null check (jsonb_typeof(data)='object' and pg_column_size(data)<16000),
  updated_by bigint not null,
  updated_at timestamptz not null default now(),
  primary key (subsidiary_id,kind,entity_id)
);
create table gentia_fe_cr.drafts (
  subsidiary_id bigint not null references public.subsidiaries,
  source_kind text not null,
  source_id bigint not null,
  document_type text not null,
  payload jsonb not null check (jsonb_typeof(payload)='object' and pg_column_size(payload)<512000),
  updated_by bigint not null,
  updated_at timestamptz not null default now(),
  primary key (subsidiary_id,source_kind,source_id,document_type)
);
create table gentia_fe_cr.documents (
  id uuid primary key default gen_random_uuid(),
  subsidiary_id bigint not null references public.subsidiaries,
  source_kind text not null,
  source_id bigint not null,
  document_type text not null,
  source_number text not null,
  payload jsonb not null,
  state text not null default 'sending',
  created_by bigint not null,
  created_at timestamptz not null default now(),
  provider_id text unique,
  clave text,
  consecutivo text
);
create unique index fe_cr_source_once on gentia_fe_cr.documents
(subsidiary_id,source_kind,source_id,(case when document_type in ('05','06','07') then 'MR' when document_type in ('01','04','09') then 'SALE' else document_type end));
alter table gentia_fe_cr.profiles enable row level security;
alter table gentia_fe_cr.drafts enable row level security;
alter table gentia_fe_cr.documents enable row level security;
create unique index fe_cr_receiver_message_once
on gentia_fe_cr.documents(subsidiary_id,(payload->>'claveOriginal'))
where document_type in ('05','06','07');
create index fe_cr_documents_by_company on gentia_fe_cr.documents(subsidiary_id,created_at desc);

create function gentia_fe_cr.company() returns bigint language plpgsql stable security invoker
set search_path=pg_catalog,public as $$
declare company_id bigint:=asset_posting_private.identity();
begin
 if not exists(select 1 from public.subsidiaries s join public.countries c using(country_id)
   where s.subsidiary_id=company_id and c.country_code_iso2='CR' and s.is_active) then
   raise exception using errcode='42501',message='Disponible para sociedades activas de Costa Rica.';
 end if;
 return company_id;
end $$;

create function gentia_fe_cr.source_permission(kind text, action text) returns void language plpgsql stable security invoker
set search_path=pg_catalog,public as $$
declare resource text:=case kind when 'sale' then 'sales:invoices' when 'credit' then 'sales:credit-notes'
 when 'debit' then 'sales:debit-notes' when 'payment' then 'sales:customer-payments'
 when 'purchase' then 'purchasing:supplier-invoices' end;
begin
 if resource is null then raise exception using errcode='22023',message='Origen de comprobante desconocido.';end if;
 perform public.security_assert_role_access(resource,action);
end $$;

-- Each source is identified by its immutable ERP ID, not by its displayed number.
create view gentia_fe_cr.sources as
 select 'sale'::text kind,i.invoice_id id,i.subsidiary_id,i.invoice_number number,i.transaction_id,
        i.invoice_date date,i.currency_id,i.exchange_rate,i.customer_id party_id,i.voided_at is null and not coalesce(i.is_opening_balance,false) eligible,i.total_amount total,i.xmin::text revision
 from public.invoice i
 union all select 'credit',n.cn_id,i.subsidiary_id,n.cn_number,n.transaction_id,n.note_date,n.currency_id,n.exchange_rate,n.customer_id,true,n.amount,n.xmin::text from public.credit_note n join public.invoice i using(invoice_id)
 union all select 'debit',n.dn_id,i.subsidiary_id,n.dn_number,n.transaction_id,n.note_date,n.currency_id,n.exchange_rate,n.customer_id,true,n.amount,n.xmin::text from public.debit_note n join public.invoice i using(invoice_id)
 union all select 'payment',p.payment_id,t.subsidiary_id,p.payment_number,p.transaction_id,p.payment_date,p.currency_id,p.exchange_rate,p.customer_id,p.status='APROBADO',p.amount_received,p.xmin::text from public.customer_payment p join public."transaction" t using(transaction_id)
 union all select 'purchase',i.invoice_id,i.subsidiary_id,i.invoice_number,i.transaction_id,i.invoice_date,i.currency_id,i.exchange_rate,i.supplier_id,not coalesce(i.is_opening_balance,false),i.total_amount,i.xmin::text from public.supplier_invoice i;

create function gentia_fe_cr.entity_catalog(sid bigint,kind text)
returns table(id bigint,name text,identification text,email text)
language plpgsql stable security invoker set search_path=pg_catalog,public as $$
begin
 case kind
 when 'company' then return query select s.subsidiary_id,s.name::text,s.tax_id::text,s.email::text from public.subsidiaries s where s.subsidiary_id=sid;
 when 'customer' then return query select c.customer_id,c.company_name::text,c.tax_id::text,c.email::text from public.customers c
  where c.primary_subsidiary_id=sid or exists(select 1 from public.entity_subsidiaries x where x.customer_id=c.customer_id and x.subsidiary_id=sid);
 when 'supplier' then return query select s.supplier_id,s.company_name::text,s.tax_id::text,s.email::text from public.suppliers s
  where s.primary_subsidiary_id=sid or exists(select 1 from public.entity_subsidiaries x where x.supplier_id=s.supplier_id and x.subsidiary_id=sid);
 when 'product' then return query select p.product_id,p.display_name::text,null::text,null::text
  from public.products p join public.product_subsidiaries x using(product_id) where x.subsidiary_id=sid and x.is_active;
 when 'tax' then return query select c.tax_code_id,c.code_name::text,null::text,null::text
  from public.tax_codes c where c.subsidiary_id=sid or exists(select 1 from public.tax_code_subsidiaries x where x.tax_code_id=c.tax_code_id and x.subsidiary_id=sid);
 else raise exception using errcode='22023',message='Ficha fiscal desconocida.';
 end case;
end $$;

create function public.gentia_fe_cr_context(p_action text,p_kind text default null,p_id bigint default null,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=gentia_fe_cr.company(); resource text; source gentia_fe_cr.sources;
 profile jsonb; party jsonb; lines jsonb; related jsonb; party_kind text;
begin
 if p_action='availability' then return jsonb_build_object('enabled',true,'id',sid);end if;
 if p_action='company' then
  perform public.security_assert_role_access('organization:subsidiaries','view');
  return (select jsonb_build_object('id',e.id,'name',e.name,'identification',e.identification,'data',coalesce(f.data,'{}'))
   from gentia_fe_cr.entity_catalog(sid,'company') e left join gentia_fe_cr.profiles f on f.subsidiary_id=sid and f.kind='company' and f.entity_id=sid);
 end if;
 if p_action in ('profiles','profile-save') then
  resource:=case p_kind when 'company' then 'organization:subsidiaries' when 'customer' then 'entities:customers'
    when 'supplier' then 'entities:suppliers' when 'product' then 'inventory:products' when 'tax' then 'configuration:tax-codes' end;
  if resource is null then raise exception using errcode='22023',message='Ficha fiscal desconocida.';end if;
  perform public.security_assert_role_access(resource,case when p_action='profiles' then 'view' else 'edit' end);
  if p_action='profiles' then
   return (select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('data',coalesce(f.data,'{}')) order by e.name),'[]')
    from gentia_fe_cr.entity_catalog(sid,p_kind) e left join gentia_fe_cr.profiles f on f.subsidiary_id=sid and f.kind=p_kind and f.entity_id=e.id where p_id is null or e.id=p_id);
  end if;
  if not exists(select 1 from gentia_fe_cr.entity_catalog(sid,p_kind) e where e.id=p_id) then
   raise exception using errcode='42501',message='Entidad fuera de la sociedad activa.';
  end if;
  insert into gentia_fe_cr.profiles values(sid,p_kind,p_id,p_data,public.app_user_id(),now())
  on conflict(subsidiary_id,kind,entity_id) do update set data=excluded.data,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
  return jsonb_build_object('ok',true);
 end if;
 perform gentia_fe_cr.source_permission(p_kind,case when p_action in ('emit','draft-save') then 'edit' else 'view' end);
 if p_action='list' then
  return (select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc),'[]') from (
    select id,source_id,source_number,document_type,state,clave,consecutivo,created_at,provider_id is not null available
    from gentia_fe_cr.documents where subsidiary_id=sid and source_kind=p_kind order by created_at desc limit 200) d);
 end if;
 if p_action='document' then
  return (select jsonb_build_object('sid',sid,'providerId',provider_id,'number',source_number) from gentia_fe_cr.documents
   where subsidiary_id=sid and source_kind=p_kind and id::text=p_data->>'id' and provider_id is not null);
 end if;
 if p_action not in ('source','emit','sources','draft-save') then raise exception using errcode='22023',message='Acción desconocida.';end if;
 if p_action='sources' then
  return (select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.id desc),'[]') from
   (select x.id,x.number,x.date from gentia_fe_cr.sources x join public."transaction" t on t.transaction_id=x.transaction_id and t.subsidiary_id=sid
    join public.status st using(status_id) where x.subsidiary_id=sid and x.kind=p_kind and x.eligible and st.code in('APROBADO','CONTABILIZADO')
    order by x.date desc,x.id desc limit 100) s);
 end if;
 select x.* into source from gentia_fe_cr.sources x join public."transaction" t on t.transaction_id=x.transaction_id and t.subsidiary_id=sid
 join public.status st using(status_id) where x.id=p_id and x.kind=p_kind and x.subsidiary_id=sid and x.eligible and st.code in('APROBADO','CONTABILIZADO');
 if not found then raise exception using errcode='42501',message='Seleccione una transacción finalizada de la sociedad activa.';end if;
 if p_action='draft-save' then
  insert into gentia_fe_cr.drafts(subsidiary_id,source_kind,source_id,document_type,payload,updated_by)
  values(sid,p_kind,p_id,p_data->>'type',p_data->'payload',public.app_user_id())
  on conflict(subsidiary_id,source_kind,source_id,document_type)
  do update set payload=excluded.payload,updated_by=excluded.updated_by,updated_at=now();
  return jsonb_build_object('ok',true);
 end if;
 select data into profile from gentia_fe_cr.profiles where subsidiary_id=sid and kind='company' and entity_id=sid;
 party_kind:=case when p_kind='purchase' then 'supplier' else 'customer' end;
 select jsonb_build_object('nombre',e.name,'numeroIdentificacion',e.identification,'correoElectronico',e.email)||coalesce(f.data,'{}')
 into party from gentia_fe_cr.entity_catalog(sid,party_kind) e left join gentia_fe_cr.profiles f on f.subsidiary_id=sid and f.kind=party_kind and f.entity_id=e.id
 where e.id=source.party_id;

 select coalesce(jsonb_agg(jsonb_build_object('id',l.line_id,'cantidad',coalesce(l.quantity,1),'precioUnitario',coalesce(l.unit_price,l.amount),
 'importe',l.amount,'impuestoERP',l.tax_amount,'tarifa',l.tax_rate,'detalle',coalesce(nullif(l.note,''),p.display_name),
 'producto',fp.data,'impuesto',ft.data) order by l.line_id),'[]') into lines
 from (
  select line_id,product_id,quantity,unit_price,amount,tax_code_id,tax_rate,tax_amount,note from public.sales_invoice_line where p_kind='sale' and invoice_id=p_id
  union all select line_id,product_id,quantity,unit_price,amount,tax_code_id,tax_rate,tax_amount,note from public.sales_note_line where p_kind in('credit','debit') and note_kind=case when p_kind='credit' then 'CREDIT' else 'DEBIT' end and note_id=p_id
  union all select line_id,null,quantity,unit_price,amount,tax_code_id,tax_rate,tax_amount,note from public.supplier_invoice_line where p_kind='purchase' and invoice_id=p_id
 ) l left join public.products p using(product_id)
 left join gentia_fe_cr.profiles fp on fp.subsidiary_id=sid and fp.kind='product' and fp.entity_id=l.product_id
 left join gentia_fe_cr.profiles ft on ft.subsidiary_id=sid and ft.kind='tax' and ft.entity_id=l.tax_code_id;

 if p_kind='payment' then
  select coalesce(jsonb_agg(jsonb_build_object('amount',a.amount,'number',i.invoice_number,'key',d.clave, 'date',i.invoice_date,
   'type',case d.document_type when '09' then '19' else d.document_type end) order by a.application_id),'[]') into related
  from public.customer_payment_application a join public.invoice i using(invoice_id)
  left join gentia_fe_cr.documents d on d.subsidiary_id=sid and d.source_kind='sale' and d.source_id=i.invoice_id and d.state='accepted'
  where a.payment_id=p_id and i.subsidiary_id=sid;
 elsif p_kind in ('credit','debit') then
  select jsonb_build_array(jsonb_build_object('number',i.invoice_number,'key',d.clave,'date',i.invoice_date,'type',case d.document_type when '09' then '19' else d.document_type end)) into related
  from public.invoice i left join gentia_fe_cr.documents d on d.subsidiary_id=sid and d.source_kind='sale' and d.source_id=i.invoice_id and d.state='accepted'
  where i.subsidiary_id=sid and i.invoice_id=case p_kind when 'credit' then (select invoice_id from public.credit_note where cn_id=p_id) else (select invoice_id from public.debit_note where dn_id=p_id) end;
 end if;
 return to_jsonb(source)||jsonb_build_object('actor',public.app_user_id(),'company',coalesce(profile,'{}'),'party',party,'lines',lines,'related',coalesce(related,'[]'),
 'draft',(select payload from gentia_fe_cr.drafts where subsidiary_id=sid and source_kind=p_kind and source_id=p_id and document_type=p_data->>'type'),
 'currency',(select currency_code from public.currencies where currency_id=source.currency_id),
 'functionalCurrency',(select c.currency_code from public.subsidiaries s join public.currencies c using(currency_id) where s.subsidiary_id=sid));
end $$;
revoke all on function public.gentia_fe_cr_context(text,text,bigint,jsonb) from public,anon;
grant execute on function public.gentia_fe_cr_context(text,text,bigint,jsonb) to authenticated;

-- Serialize changes to the source while a sandbox request is in progress.
create function gentia_fe_cr.protect_source() returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare row_data jsonb:=to_jsonb(old); kind text:=tg_argv[0]; record_id bigint:=(row_data->>tg_argv[1])::bigint;
begin
 if tg_op='UPDATE' and to_jsonb(new)=row_data then return new;end if;
 if exists(select 1 from gentia_fe_cr.documents d where d.source_kind=kind and d.source_id=record_id
   and d.state='sending' and d.created_at>now()-interval '1 minute') then
  raise exception using errcode='55000',message='Hay un envío electrónico en curso. Intente guardar de nuevo en un momento.';
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
create trigger gentia_fe_cr_protect_source before update or delete on public.invoice
for each row execute function gentia_fe_cr.protect_source('sale','invoice_id');
create trigger gentia_fe_cr_protect_source before update or delete on public.credit_note
for each row execute function gentia_fe_cr.protect_source('credit','cn_id');
create trigger gentia_fe_cr_protect_source before update or delete on public.debit_note
for each row execute function gentia_fe_cr.protect_source('debit','dn_id');
create trigger gentia_fe_cr_protect_source before update or delete on public.customer_payment
for each row execute function gentia_fe_cr.protect_source('payment','payment_id');
create trigger gentia_fe_cr_protect_source before update or delete on public.supplier_invoice
for each row execute function gentia_fe_cr.protect_source('purchase','invoice_id');

create function public.gentia_fe_cr_track(p_action text,p jsonb) returns jsonb language plpgsql
security definer set search_path=pg_catalog,public,pg_temp as $$
declare d gentia_fe_cr.documents; row_revision text; source_key bigint;
begin
 if p_action='reserve' then
  source_key:=(p->>'sourceId')::bigint;
  case p->>'kind'
   when 'sale' then select xmin::text into row_revision from public.invoice where invoice_id=source_key for update;
   when 'credit' then select xmin::text into row_revision from public.credit_note where cn_id=source_key for update;
   when 'debit' then select xmin::text into row_revision from public.debit_note where dn_id=source_key for update;
   when 'payment' then select xmin::text into row_revision from public.customer_payment where payment_id=source_key for update;
   when 'purchase' then select xmin::text into row_revision from public.supplier_invoice where invoice_id=source_key for update;
   else return null;
  end case;
  if row_revision is null or row_revision is distinct from p->>'revision' then return null;end if;
  insert into gentia_fe_cr.documents(subsidiary_id,source_kind,source_id,document_type,source_number,payload,created_by)
  values((p->>'sid')::bigint,p->>'kind',(p->>'sourceId')::bigint,p->>'type',p->>'number',p->'payload',(p->>'actor')::bigint)
  on conflict do nothing returning * into d;
  return case when d.id is null then null else jsonb_build_object('id',d.id) end;
 end if;
 if p_action='settle' then
  update gentia_fe_cr.documents set provider_id=coalesce(p->>'providerId',provider_id),state=p->>'state',
   clave=coalesce(p->>'clave',clave),consecutivo=coalesce(p->>'consecutivo',consecutivo)
  where id::text=p->>'id' returning * into d;
  return jsonb_build_object('id',d.id,'state',d.state);
 end if;
 if p_action='discard' then
  delete from gentia_fe_cr.documents where id::text=p->>'id' and state='sending' and provider_id is null;
  return null;
 end if;
 raise exception using errcode='22023',message='Acción desconocida.';
end $$;
revoke all on function public.gentia_fe_cr_track(text,jsonb) from public,anon,authenticated;
grant execute on function public.gentia_fe_cr_track(text,jsonb) to service_role;

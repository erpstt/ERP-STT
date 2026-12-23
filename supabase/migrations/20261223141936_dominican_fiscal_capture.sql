-- Supplemental capture: no accounting writes and no historical backfill.
set local lock_timeout='5s';
set local statement_timeout='60s';
create schema dominican_fiscal_private;
revoke all on schema dominican_fiscal_private from public,anon,authenticated,service_role;
create table dominican_fiscal_private.capture (
 subsidiary_id bigint not null references public.subsidiaries(subsidiary_id),
 kind text not null check(kind in('purchase','sale','purchase-credit','purchase-debit','sale-credit','sale-debit','supplier-payment','customer-payment')),
 source_id bigint not null,
 related_id bigint not null default 0,
 data jsonb not null check(jsonb_typeof(data)='object'),
 version bigint not null default 1,
 updated_at timestamptz not null default now(),
 updated_by uuid not null,
 primary key(subsidiary_id,kind,source_id,related_id)
);
alter table dominican_fiscal_private.capture enable row level security;
create table dominican_fiscal_private.history (
 id bigint generated always as identity primary key,
 subsidiary_id bigint not null,kind text not null,source_id bigint not null,
 related_id bigint not null default 0,
 data jsonb not null,version bigint not null,changed_at timestamptz not null default now(),changed_by uuid not null
);
alter table dominican_fiscal_private.history enable row level security;
revoke all on all tables in schema dominican_fiscal_private from public,anon,authenticated,service_role;
create function public.dominican_fiscal_capture(p_action text,p_kind text,p_id bigint,p_data jsonb default null,p_version bigint default null,p_related bigint default 0)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint; source jsonb; saved dominican_fiscal_private.capture; resource text; country text; k text; total numeric:=0; n numeric; v bigint; related bigint; applications jsonb:='[]';
begin
 if p_action not in('get','save') or p_kind not in('purchase','sale','purchase-credit','purchase-debit','sale-credit','sale-debit','supplier-payment','customer-payment') or p_id is null or p_id<=0 then raise exception using errcode='22023',message='Documento fiscal inválido.';end if;
 if p_related is null or p_related<0 or (p_kind in('purchase','sale','purchase-credit','purchase-debit','sale-credit','sale-debit') and p_related<>0) then raise exception using errcode='22023',message='Referencia fiscal invalida.';end if;
 resource:=case p_kind when 'purchase-credit' then 'purchasing:supplier-credit-notes' when 'purchase-debit' then 'purchasing:supplier-debit-notes' when 'sale-credit' then 'sales:credit-notes' when 'sale-debit' then 'sales:debit-notes' when 'purchase' then 'purchasing:supplier-invoices' when 'sale' then 'sales:invoices' when 'supplier-payment' then 'purchasing:supplier-payments' else 'sales:customer-payments' end;
 sid:=asset_posting_private.access(resource,case when p_action='save' then 'edit' else 'view' end);
 select c.country_code_iso2 into country from public.subsidiaries s join public.countries c using(country_id) where s.subsidiary_id=sid;
 if upper(btrim(country)) is distinct from 'DO' then
  if p_action='get' then return jsonb_build_object('applicable',false);end if;
  raise exception using errcode='42501',message='La captura fiscal solo aplica a subsidiarias de República Dominicana.';
 end if;
 case p_kind
 when 'purchase' then select to_jsonb(i) into source from public.supplier_invoice i where i.invoice_id=p_id and i.subsidiary_id=sid for share;
 when 'sale' then select to_jsonb(i) into source from public.invoice i where i.invoice_id=p_id and i.subsidiary_id=sid for share;
 when 'purchase-credit' then select to_jsonb(note_row)||jsonb_build_object('invoice_date',note_row.note_date,'invoice_number',note_row.cn_number) into source from public.supplier_credit_note note_row join public.supplier_invoice i using(invoice_id) where note_row.cn_id=p_id and i.subsidiary_id=sid for share of note_row;
 when 'purchase-debit' then select to_jsonb(note_row)||jsonb_build_object('invoice_date',note_row.note_date,'invoice_number',note_row.dn_number) into source from public.supplier_debit_note note_row join public.supplier_invoice i using(invoice_id) where note_row.dn_id=p_id and i.subsidiary_id=sid for share of note_row;
 when 'sale-credit' then select to_jsonb(note_row)||jsonb_build_object('invoice_date',note_row.note_date,'invoice_number',note_row.cn_number) into source from public.credit_note note_row join public.invoice i using(invoice_id) where note_row.cn_id=p_id and i.subsidiary_id=sid for share of note_row;
 when 'sale-debit' then select to_jsonb(note_row)||jsonb_build_object('invoice_date',note_row.note_date,'invoice_number',note_row.dn_number) into source from public.debit_note note_row join public.invoice i using(invoice_id) where note_row.dn_id=p_id and i.subsidiary_id=sid for share of note_row;
 when 'supplier-payment' then select to_jsonb(p) into source from public.supplier_payment p join public."transaction" t using(transaction_id) where p.payment_id=p_id and t.subsidiary_id=sid for share of p;
 when 'customer-payment' then select to_jsonb(p) into source from public.customer_payment p join public."transaction" t using(transaction_id) where p.payment_id=p_id and t.subsidiary_id=sid for share of p;
 end case;
 if source is null then raise exception using errcode='42501',message='Documento fuera de la subsidiaria activa.';end if;
 if p_kind='supplier-payment' then select coalesce(jsonb_agg(jsonb_build_object('id',i.invoice_id,'number',i.invoice_number) order by i.invoice_id),'[]') into applications from public.supplier_invoice i where i.subsidiary_id=sid and exists(select 1 from public.supplier_payment_application a where a.payment_id=p_id and a.invoice_id=i.invoice_id);end if;
 if p_kind='customer-payment' then select coalesce(jsonb_agg(jsonb_build_object('id',i.invoice_id,'number',i.invoice_number) order by i.invoice_id),'[]') into applications from public.invoice i where i.subsidiary_id=sid and exists(select 1 from public.customer_payment_application a where a.payment_id=p_id and a.invoice_id=i.invoice_id);end if;
 perform pg_advisory_xact_lock(hashtextextended('do-fiscal:'||sid||':'||p_kind||':'||p_id,0));
 select * into saved from dominican_fiscal_private.capture where subsidiary_id=sid and kind=p_kind and source_id=p_id and related_id=p_related;
 if p_action='save' then
  if coalesce(saved.version,0) is distinct from p_version then raise exception using errcode='40001',message='Los datos fiscales cambiaron. Recargue antes de guardar.';end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16384 then raise exception using errcode='22023',message='Datos fiscales inválidos.';end if;
  if p_kind in('purchase','sale','purchase-credit','purchase-debit','sale-credit','sale-debit') then
   if p_data->>'format' is distinct from (case when p_kind like 'purchase%' then '606' else '607' end) or coalesce(p_data->>'ncf','')!~'^(B[0-9]{10}|E[0-9]{12})$' then raise exception using errcode='22023',message='Formato o NCF inválido.';end if;
   if p_kind in('purchase-credit','purchase-debit','sale-credit','sale-debit') and nullif(p_data->>'modifiedNcf','') is null then raise exception using errcode='22023',message='Indique el NCF modificado por la nota.';end if;
   if (p_data->>'documentDate')::date is distinct from (source->>'invoice_date')::date then raise exception using errcode='22023',message='La fecha fiscal debe coincidir con el comprobante.';end if;
   if coalesce(p_data->>'identityType','') not in('1','2','3') or nullif(btrim(p_data->>'identity'),'') is null then raise exception using errcode='22023',message='Identificación fiscal requerida.';end if;
   if (p_data->>'identityType'='1' and p_data->>'identity'!~'^[0-9]{9}$') or (p_data->>'identityType'='2' and p_data->>'identity'!~'^[0-9]{11}$') then raise exception using errcode='22023',message='Identificación fiscal inválida.';end if;
   if nullif(p_data->>'modifiedNcf','') is not null and (p_data->>'modifiedNcf'!~'^(B[0-9]{10}|E[0-9]{12})$' or p_data->>'modifiedNcf'=p_data->>'ncf') then raise exception using errcode='22023',message='Comprobante modificado inválido.';end if;
   if coalesce((p_data->>'category')::int,0) not between 1 and (case when p_kind like 'purchase%' then 11 else 6 end) then raise exception using errcode='22023',message='Categoría fiscal inválida.';end if;
   foreach k in array array['goods','services','itbis','itbisCost','itbisProportional','selectiveTax','otherTax','legalTip'] loop
    if coalesce(p_data->>k,'')!~'^[0-9]+$' then raise exception using errcode='22023',message='Importes fiscales inválidos.';end if;
    n:=(p_data->>k)::numeric;if n>9007199254740991 then raise exception using errcode='22023',message='Importe fuera de rango.';end if;
    if k not in('itbisCost','itbisProportional') then total:=total+n;end if;
   end loop;
   if (p_data->>'itbisCost')::numeric>(p_data->>'itbis')::numeric or (p_data->>'itbisProportional')::numeric>(p_data->>'itbis')::numeric then raise exception using errcode='22023',message='ITBIS al costo o proporcional supera el facturado.';end if;
   if p_kind like 'purchase%' and coalesce((p_data->>'purchasePaymentMethod')::int,0) not between 1 and 7 then raise exception using errcode='22023',message='Forma de pago requerida.';end if;
   if p_kind like 'sale%' then
    if jsonb_typeof(p_data->'saleMethods') is distinct from 'object' then raise exception using errcode='22023',message='Distribuya las formas de venta.';end if;
    n:=0;for k in select jsonb_object_keys(p_data->'saleMethods') loop
     if k not in('cash','bank','card','credit','voucher','barter','other') or coalesce(p_data->'saleMethods'->>k,'')!~'^[0-9]+$' then raise exception using errcode='22023',message='Forma de venta inválida.';end if;
     n:=n+(p_data->'saleMethods'->>k)::numeric;
    end loop;
    if n<>total then raise exception using errcode='22023',message='Las formas de venta no concilian con el total.';end if;
   end if;
  else
   if p_data->>'eventId' is distinct from p_id::text then raise exception using errcode='22023',message='Evento de pago inválido.';end if;
   related:=(p_data->>'sourceId')::bigint;
   if related is distinct from p_related then raise exception using errcode='22023',message='Factura de liquidacion invalida.';end if;
   if related is null or not exists(select 1 from jsonb_array_elements(applications) a where (a->>'id')::bigint=related) then raise exception using errcode='42501',message='La factura no pertenece a las aplicaciones del pago o cobro.';end if;
   perform (p_data->>'date')::date;
   if nullif(p_data->>'date','') is null then raise exception using errcode='22023',message='Fecha de retención requerida.';end if;
   foreach k in array array['amount','itbisWithheld','isrWithheld'] loop
    if coalesce(p_data->>k,'')!~'^[0-9]+$' or (p_data->>k)::numeric>9007199254740991 then raise exception using errcode='22023',message='Importes de liquidación inválidos.';end if;
   end loop;
   if p_kind='supplier-payment' and (p_data->>'isrWithheld')::numeric>0 and coalesce((p_data->>'isrType')::int,0) not between 1 and 9 then raise exception using errcode='22023',message='Tipo de retención ISR requerido.';end if;
  end if;
  v:=coalesce(saved.version,0)+1;
  insert into dominican_fiscal_private.capture values(sid,p_kind,p_id,p_related,p_data,v,now(),auth.uid()) on conflict(subsidiary_id,kind,source_id,related_id) do update set data=excluded.data,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
  insert into dominican_fiscal_private.history(subsidiary_id,kind,source_id,related_id,data,version,changed_by)values(sid,p_kind,p_id,p_related,p_data,v,auth.uid());
  select * into saved from dominican_fiscal_private.capture where subsidiary_id=sid and kind=p_kind and source_id=p_id and related_id=p_related;
 end if;
 return jsonb_build_object('applicable',true,'subsidiaryId',sid,'applications',applications,'data',saved.data,'version',coalesce(saved.version,0),'documentDate',source->>'invoice_date','number',coalesce(source->>'invoice_number',p_id::text));
end$$;
revoke all on function public.dominican_fiscal_capture(text,text,bigint,jsonb,bigint,bigint) from public,anon,service_role;
grant execute on function public.dominican_fiscal_capture(text,text,bigint,jsonb,bigint,bigint) to authenticated;
notify pgrst,'reload schema';

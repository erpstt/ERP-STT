set local lock_timeout='5s';
set local statement_timeout='60s';

-- Internal data only. The public context checks the active company and source permissions first.
create function gentia_fe_cr.purchase_defaults(sid bigint,iid bigint)returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object(
  'memo',i.memo,
  'hasFiscalName',nullif(btrim(f.data->>'nombre'),'')is not null,
  'paymentMethod',case when s.payment_bank_id is not null and
    (nullif(btrim(s.payment_iban),'')is not null or nullif(btrim(s.payment_account_number),'')is not null)then '04'end,
  'paymentMethodSource',case when s.payment_bank_id is not null and
    (nullif(btrim(s.payment_iban),'')is not null or nullif(btrim(s.payment_account_number),'')is not null)
    then 'Transferencia sugerida según la cuenta bancaria del proveedor; confirme el medio pactado.'end,
  'party',jsonb_strip_nulls(jsonb_build_object(
   'ubicacion',case when nullif(btrim(s.address),'')is not null then jsonb_build_object('otrasSenas',left(btrim(s.address),250))end,
   'telefono',case when regexp_replace(s.phone,'[^0-9]','','g')~'^[0-9]{8}$'
    then jsonb_build_object('codigoPais','506','numTelefono',regexp_replace(s.phone,'[^0-9]','','g'))
    when regexp_replace(s.phone,'[^0-9]','','g')~'^506[0-9]{8}$'
    then jsonb_build_object('codigoPais','506','numTelefono',right(regexp_replace(s.phone,'[^0-9]','','g'),8))end
  )))
 from public.supplier_invoice i join public.suppliers s using(supplier_id)
 left join gentia_fe_cr.profiles f on f.subsidiary_id=sid and f.kind='supplier'and f.entity_id=s.supplier_id
 where i.invoice_id=iid and i.subsidiary_id=sid;
$$;
revoke all on function gentia_fe_cr.purchase_defaults(bigint,bigint)from public,anon,authenticated,service_role;

do $patch$
declare definition text:=pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure);
 marker text:=$marker$'saleTerms',case when p_kind='sale' then ($marker$;
 tail text:=$marker$'functionalCurrency',(select c.currency_code$marker$;
begin
 if position(marker in definition)=0 or position(tail in definition)=0 then raise exception 'Contexto fiscal inesperado.';end if;
 definition:=replace(definition,marker,$replace$'saleTerms',case when p_kind='purchase' then (
   select jsonb_build_object('name',pt.term_name,'days',coalesce(i.due_date-i.invoice_date,pt.days_due))
   from public.supplier_invoice i left join public.payment_terms pt on pt.term_id=i.payment_term_id
   where i.invoice_id=source.id and i.subsidiary_id=sid
 ) when p_kind='sale' then ($replace$);
 definition:=replace(definition,tail,$replace$'purchaseDefaults',case when p_kind='purchase' then gentia_fe_cr.purchase_defaults(sid,source.id)end,
 'functionalCurrency',(select c.currency_code$replace$);
 execute definition;
end $patch$;
notify pgrst,'reload schema';

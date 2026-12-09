create or replace function gentia_fe_cr.supports_replacement(kind text, document_type text)
returns boolean language sql immutable
set search_path = pg_catalog as $function$
  select coalesce(
    (kind = 'sale' and document_type in ('01','04','09'))
    or (kind = 'debit' and document_type = '02')
    or (kind = 'credit' and document_type = '03')
    or (kind = 'purchase' and document_type in ('05','06','07','08'))
    or (kind = 'payment' and document_type = '10'), false);
$function$;

-- Preserve the existing grants, eligibility checks and one-active-attempt rule.
do $migration$
declare
  definition text;
  fragment record;
  fn regprocedure;
begin
  definition := replace(pg_get_functiondef('public.gentia_fe_cr_replace_document(text,jsonb)'::regprocedure), chr(13), '');
  if strpos(definition,$old$when 'debit' then select xmin::text into row_revision from public.debit_note where dn_id = source_key for update;$old$)=0 then
    raise exception 'No se encontró el bloqueo esperado de la transacción fiscal.';
  end if;
  execute replace(definition,
    $old$when 'debit' then select xmin::text into row_revision from public.debit_note where dn_id = source_key for update;$old$,
    $new$when 'debit' then select xmin::text into row_revision from public.debit_note where dn_id = source_key for update;
    when 'purchase' then select xmin::text into row_revision from public.supplier_invoice where invoice_id = source_key for update;
    when 'payment' then select xmin::text into row_revision from public.customer_payment where payment_id = source_key for update;$new$);

  definition := replace(pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure), chr(13), '');
  for fragment in
    select * from (values
      ($old$'type',case d.document_type when '09' then '19' else d.document_type end) order by a.application_id)$old$,
       $new$'type',case d.document_type when '09' then '19' else d.document_type end,
   'saleCondition',d.payload->>'condicionVenta','receiverId',d.payload#>>'{receptor,numeroIdentificacion}') order by a.application_id)$new$),
      ($old$and d.state='accepted'
  where a.payment_id=p_id and i.subsidiary_id=sid;$old$,
       $new$and d.state='accepted' and d.superseded_at is null
  where a.payment_id=p_id and i.subsidiary_id=sid;$new$)
    ) as patches(before, after)
  loop
    if length(definition)-length(replace(definition,fragment.before,''))<>length(fragment.before) then
      raise exception 'No se encontró la definición esperada de las facturas del cobro.';
    end if;
    definition := replace(definition,fragment.before,fragment.after);
  end loop;
  execute definition;

  foreach fn in array array[
    'public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure,
    'public.gentia_fe_cr_transaction_documents(text,bigint,boolean)'::regprocedure,
    'public.gentia_fe_cr_replace_document(text,jsonb)'::regprocedure
  ] loop
    definition := pg_get_functiondef(fn);
    if strpos(definition,'^[0-9]{50}$')=0 then
      raise exception 'No se encontró el formato esperado de clave fiscal en %.',fn;
    end if;
    execute replace(definition,'^[0-9]{50}$','^[0-9A-Za-z]{50}$');
  end loop;
end;
$migration$;

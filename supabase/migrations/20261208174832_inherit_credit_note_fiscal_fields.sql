-- Read the original sale and the issued credit under the existing fiscal boundary.
do $credit_prefill$
declare
  definition text := pg_get_functiondef(
    'public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure
  );
  original_marker constant text := $marker$case d.document_type when '09' then '19' else d.document_type end)) into related$marker$;
  original_data constant text := $original$case d.document_type when '09' then '19' else d.document_type end,
    'originalSale',case when p_kind='credit' and d.id is not null then jsonb_build_object(
      'condicionVenta',d.payload->'condicionVenta',
      'condicionVentaOtros',d.payload->'condicionVentaOtros',
      'plazoCredito',d.payload->'plazoCredito',
      'medioPago',d.payload->'medioPago',
      'fechaEmision',d.payload->'fechaEmision',
      'total',i.total_amount
    ) end)) into related$original$;
  draft_marker constant text := $marker$'currency',(select currency_code from public.currencies where currency_id=source.currency_id),$marker$;
  issued_data constant text := $issued$'issuedCredit',case when p_kind='credit' then (
   select jsonb_build_object('payload',d.payload,'consecutivo',d.consecutivo,'state',d.state,'haciendaStatus',d.hacienda_status)
   from gentia_fe_cr.documents d
   where d.subsidiary_id=sid and d.source_kind='credit' and d.source_id=source.id and d.document_type='03'
 ) end,
 $issued$;
begin
  if strpos(definition,original_data)>0 and strpos(definition,issued_data)>0 then return;end if;
  if length(definition)-length(replace(definition,original_marker,''))<>length(original_marker)
    or length(definition)-length(replace(definition,draft_marker,''))<>length(draft_marker) then
    raise exception 'No se encontró el contexto fiscal de la nota de crédito.';
  end if;
  execute replace(replace(definition,original_marker,original_data),draft_marker,issued_data||draft_marker);
end
$credit_prefill$;

-- Add a batch read to the existing Costa Rica company and role boundary.
do $catalog_status$
declare
  definition text := pg_get_functiondef(
    'public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure
  );
  marker constant text := $marker$if p_action='list' then$marker$;
  branch constant text := $branch$if p_action='catalog-status' then
  if p_kind not in ('sale','credit','debit') then
   raise exception using errcode='22023',message='Tipo de documento de ventas inválido.';
  end if;
  return jsonb_build_object(
   'companyId',sid,
   'documents',coalesce((
    select jsonb_agg(jsonb_build_object(
     'sourceId',d.source_id::text,
     'consecutivo',case when d.provider_id is not null then d.consecutivo end,
     'state',d.state,
     'haciendaStatus',d.hacienda_status
    ))
    from gentia_fe_cr.documents d
    where d.subsidiary_id=sid and d.source_kind=p_kind
      and case p_kind
        when 'sale' then d.document_type in ('01','04','09') and sales_invoice_private.visible(d.source_id)
        when 'credit' then d.document_type='03' and sales_note_private.visible('CREDIT',d.source_id)
        when 'debit' then d.document_type='02' and sales_note_private.visible('DEBIT',d.source_id)
      end
   ),'[]'::jsonb)
  );
 end if;
 $branch$;
begin
  if strpos(definition,branch)>0 then return; end if;
  if length(definition)-length(replace(definition,marker,''))<>length(marker) then
    raise exception 'No se encontró la consulta de comprobantes de Costa Rica.';
  end if;
  execute replace(definition,marker,branch||marker);
end
$catalog_status$;

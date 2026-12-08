-- Match the document families enforced by the fe_cr_source_once unique index.
create function gentia_fe_cr.emission_group(document_type text)
returns text language sql immutable strict set search_path=pg_catalog as $group$
  select case
    when document_type in ('01','04','09') then 'SALE'
    when document_type in ('05','06','07') then 'MR'
    else document_type
  end
$group$;
revoke all on function gentia_fe_cr.emission_group(text) from public,anon,authenticated,service_role;

do $pending_sources$
declare
  definition text := pg_get_functiondef(
    'public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure
  );
  sources_marker constant text := 'order by x.date desc,x.id desc limit 100) s);';
  credit_marker constant text := $marker$'issuedCredit',case when p_kind='credit' then ($marker$;
  sources_filter constant text := $filter$and not exists (
      select 1 from gentia_fe_cr.documents d
      where d.subsidiary_id=sid and d.source_kind=x.kind and d.source_id=x.id
        and (p_data->>'type' is null
          or gentia_fe_cr.emission_group(d.document_type)=gentia_fe_cr.emission_group(p_data->>'type'))
    )
    $filter$;
  issued_projection constant text := $projection$'issuedDocument',case when p_kind<>'credit' then (
   select jsonb_build_object('type',d.document_type,'payload',d.payload,'consecutivo',d.consecutivo,
     'state',d.state,'haciendaStatus',d.hacienda_status)
   from gentia_fe_cr.documents d
   where d.subsidiary_id=sid and d.source_kind=p_kind and d.source_id=source.id
     and gentia_fe_cr.emission_group(d.document_type)=gentia_fe_cr.emission_group(p_data->>'type')
 ) end,
 $projection$;
begin
  if length(definition)-length(replace(definition,sources_marker,''))<>length(sources_marker)
    or length(definition)-length(replace(definition,credit_marker,''))<>length(credit_marker) then
    raise exception 'No se encontró la consulta de transacciones para facturación electrónica.';
  end if;
  execute replace(replace(definition,sources_marker,sources_filter||sources_marker),credit_marker,issued_projection||credit_marker);
end
$pending_sources$;

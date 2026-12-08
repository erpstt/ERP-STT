alter table gentia_fe_cr.documents
  add column replaces_id uuid references gentia_fe_cr.documents(id),
  add column superseded_at timestamptz,
  add constraint fe_cr_credit_replacement_only check (
    (replaces_id is null and superseded_at is null)
    or (source_kind = 'credit' and document_type = '03' and replaces_id is distinct from id
      and (superseded_at is null or state = 'rejected'))
  );

create unique index fe_cr_credit_replaces_once on gentia_fe_cr.documents (replaces_id)
where replaces_id is not null;

drop index gentia_fe_cr.fe_cr_source_once;
create unique index fe_cr_source_once on gentia_fe_cr.documents (
  subsidiary_id, source_kind, source_id, gentia_fe_cr.emission_group(document_type)
) where superseded_at is null;

create function public.gentia_fe_cr_replace_credit(p_action text, p jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $function$
declare
  prior gentia_fe_cr.documents;
  attempt gentia_fe_cr.documents;
  note_id bigint;
  row_revision text;
begin
  if p_action = 'reserve' then
    if p->>'kind' is distinct from 'credit' or p->>'type' is distinct from '03' then return null; end if;
    note_id := (p->>'sourceId')::bigint;

    select n.xmin::text into row_revision
    from public.credit_note n
    join public."transaction" t on t.transaction_id = n.transaction_id
    join public.status s on s.status_id = t.status_id
    where n.cn_id = note_id and t.subsidiary_id = (p->>'sid')::bigint
      and s.code in ('APROBADO','CONTABILIZADO')
    for update of n;
    if row_revision is null or row_revision is distinct from p->>'revision' then return null; end if;

    select d.* into prior from gentia_fe_cr.documents d
    where d.id = (p->>'replaceId')::uuid and d.subsidiary_id = (p->>'sid')::bigint
      and d.source_kind = 'credit' and d.source_id = note_id and d.document_type = '03'
      and d.state = 'rejected' and d.superseded_at is null
      and d.provider_id is not null and d.clave ~ '^[0-9]{50}$'
    for update;
    if not found then return null; end if;

    update gentia_fe_cr.documents set superseded_at = now() where id = prior.id;
    insert into gentia_fe_cr.documents
      (subsidiary_id, source_kind, source_id, document_type, source_number, payload, created_by, replaces_id)
    values
      (prior.subsidiary_id, 'credit', note_id, '03', p->>'number', p->'payload', (p->>'actor')::bigint, prior.id)
    returning * into attempt;
    return jsonb_build_object('id',attempt.id);
  elsif p_action = 'discard' then
    select d.source_id into note_id from gentia_fe_cr.documents d
    where d.id = (p->>'id')::uuid and d.replaces_id is not null;
    if not found then return null; end if;
    perform 1 from public.credit_note n where n.cn_id = note_id for update;

    delete from gentia_fe_cr.documents d
    where d.id = (p->>'id')::uuid and d.replaces_id is not null
      and d.state = 'sending' and d.provider_id is null and d.superseded_at is null
    returning * into attempt;
    if found then update gentia_fe_cr.documents set superseded_at = null where id = attempt.replaces_id; end if;
    return null;
  end if;
  raise exception using errcode = '22023', message = 'Acción desconocida.';
end;
$function$;

revoke all on function public.gentia_fe_cr_replace_credit(text,jsonb) from public, anon, authenticated;
grant execute on function public.gentia_fe_cr_replace_credit(text,jsonb) to service_role;

-- Keep the existing authenticated context and its permissions. Current summaries
-- select the active attempt. The document list includes previous attempts.
do $migration$
declare
  definition text := replace(pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure), chr(13), '');
  fragment record;
begin
  for fragment in
    select * from (values
      ($old$where d.subsidiary_id=sid and d.source_kind=p_kind
      and case p_kind$old$,
       $new$where d.subsidiary_id=sid and d.source_kind=p_kind and d.superseded_at is null
      and case p_kind$new$),
      ($old$select id,source_id,source_number,document_type,state,clave,consecutivo,created_at,provider_id is not null available$old$,
       $new$select id,source_id,source_number,document_type,state,clave,consecutivo,created_at,provider_id is not null available,
      replaces_id,superseded_at is not null as historical,
      document_type='03' and state='rejected' and superseded_at is null
        and provider_id is not null and coalesce(clave ~ '^[0-9]{50}$',false) as can_replace$new$),
      ($old$select jsonb_build_object('payload',d.payload,'consecutivo',d.consecutivo,'state',d.state,'haciendaStatus',d.hacienda_status)
   from gentia_fe_cr.documents d
   where d.subsidiary_id=sid and d.source_kind='credit' and d.source_id=source.id and d.document_type='03'$old$,
       $new$select jsonb_build_object('id',d.id,'providerId',d.provider_id,'clave',d.clave,'payload',d.payload,
     'consecutivo',d.consecutivo,'state',d.state,'haciendaStatus',d.hacienda_status)
   from gentia_fe_cr.documents d
   where d.subsidiary_id=sid and d.source_kind='credit' and d.source_id=source.id and d.document_type='03'
     and d.superseded_at is null$new$),
      ($old$if p_action='draft-save' then
  insert into gentia_fe_cr.drafts$old$,
       $new$if p_action='draft-save' then
  if p_data ? 'replaceId' and not exists (
    select 1 from gentia_fe_cr.documents d where d.id::text=p_data->>'replaceId' and d.subsidiary_id=sid
       and p_kind='credit' and d.source_kind=p_kind and d.source_id=p_id and d.document_type='03'
       and d.superseded_at is null and d.state='rejected' and d.provider_id is not null
  ) then
    raise exception using errcode='22023',message='El rechazo seleccionado dejó de estar vigente.';
  end if;
  insert into gentia_fe_cr.drafts$new$)
    ) as patches(before, after)
  loop
    if length(definition)-length(replace(definition,fragment.before,''))<>length(fragment.before) then
      raise exception 'No se encontró la definición esperada del contexto fiscal.';
    end if;
    definition := replace(definition,fragment.before,fragment.after);
  end loop;
  execute definition;

  definition := pg_get_functiondef('public.gentia_fe_cr_transaction_documents(text,bigint,boolean)'::regprocedure);
  if strpos(definition,$old$'checkedAt',d.hacienda_checked_at,'available',d.provider_id is not null)$old$)=0 then
    raise exception 'No se encontró la definición esperada del historial fiscal.';
  end if;
  execute replace(definition,$old$'checkedAt',d.hacienda_checked_at,'available',d.provider_id is not null)$old$,
    $new$'checkedAt',d.hacienda_checked_at,'available',d.provider_id is not null,
      'replacesId',d.replaces_id,'historical',d.superseded_at is not null,
      'canReplace',eligible and d.document_type='03' and d.state='rejected' and d.superseded_at is null
        and d.provider_id is not null and coalesce(d.clave ~ '^[0-9]{50}$',false))$new$);
end;
$migration$;

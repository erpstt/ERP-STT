create function gentia_fe_cr.supports_replacement(kind text, document_type text)
returns boolean language sql immutable
set search_path = pg_catalog as $function$
  select coalesce(
    (kind = 'sale' and document_type in ('01','04'))
    or (kind = 'debit' and document_type = '02')
    or (kind = 'credit' and document_type = '03'), false);
$function$;

revoke all on function gentia_fe_cr.supports_replacement(text,text) from public, anon, authenticated, service_role;

alter table gentia_fe_cr.documents
  drop constraint fe_cr_credit_replacement_only,
  add constraint fe_cr_replacement_supported_type check (
    (replaces_id is null and superseded_at is null)
    or (gentia_fe_cr.supports_replacement(source_kind, document_type) and replaces_id is distinct from id
      and (superseded_at is null or state = 'rejected'))
  );

create function public.gentia_fe_cr_replace_document(p_action text, p jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $function$
declare
  prior gentia_fe_cr.documents;
  attempt gentia_fe_cr.documents;
  document_kind text;
  document_type text;
  source_key bigint;
  company_key bigint;
  row_revision text;
begin
  if p_action = 'reserve' then
    document_kind := p->>'kind';
    document_type := p->>'type';
    source_key := (p->>'sourceId')::bigint;
    company_key := (p->>'sid')::bigint;
  elsif p_action = 'discard' then
    select d.source_kind, d.document_type, d.source_id into document_kind, document_type, source_key
    from gentia_fe_cr.documents d where d.id = (p->>'id')::uuid and d.replaces_id is not null;
  else
    raise exception using errcode = '22023', message = 'Acción desconocida.';
  end if;
  if not gentia_fe_cr.supports_replacement(document_kind, document_type) then return null; end if;

  -- Match the accounting row lock used by the first emission.
  case document_kind
    when 'sale' then select xmin::text into row_revision from public.invoice where invoice_id = source_key for update;
    when 'credit' then select xmin::text into row_revision from public.credit_note where cn_id = source_key for update;
    when 'debit' then select xmin::text into row_revision from public.debit_note where dn_id = source_key for update;
  end case;

  if p_action = 'discard' then
    delete from gentia_fe_cr.documents d
    where d.id = (p->>'id')::uuid and d.replaces_id is not null
      and d.state = 'sending' and d.provider_id is null and d.superseded_at is null
    returning * into attempt;
    if found then update gentia_fe_cr.documents set superseded_at = null where id = attempt.replaces_id; end if;
    return null;
  end if;

  if row_revision is null or row_revision is distinct from p->>'revision' then return null; end if;
  if not exists (
    select 1 from gentia_fe_cr.sources x
    join public."transaction" t on t.transaction_id = x.transaction_id and t.subsidiary_id = company_key
    join public.status s using (status_id)
    where x.kind = document_kind and x.id = source_key and x.subsidiary_id = company_key
      and x.eligible and s.code in ('APROBADO','CONTABILIZADO')
  ) then return null; end if;

  select d.* into prior from gentia_fe_cr.documents d
  where d.id = (p->>'replaceId')::uuid and d.subsidiary_id = company_key
    and d.source_kind = document_kind and d.source_id = source_key and d.document_type = p->>'type'
    and d.state = 'rejected' and d.superseded_at is null
    and d.provider_id is not null and d.clave ~ '^[0-9]{50}$'
  for update;
  if not found then return null; end if;

  update gentia_fe_cr.documents set superseded_at = now() where id = prior.id;
  insert into gentia_fe_cr.documents
    (subsidiary_id, source_kind, source_id, document_type, source_number, payload, created_by, replaces_id)
  values
    (prior.subsidiary_id, prior.source_kind, prior.source_id, prior.document_type, p->>'number',
     p->'payload', (p->>'actor')::bigint, prior.id)
  returning * into attempt;
  return jsonb_build_object('id',attempt.id);
end;
$function$;

revoke all on function public.gentia_fe_cr_replace_document(text,jsonb) from public, anon, authenticated;
grant execute on function public.gentia_fe_cr_replace_document(text,jsonb) to service_role;

-- Keep existing servers compatible while the application deploys.
create or replace function public.gentia_fe_cr_replace_credit(p_action text, p jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $function$
begin
  if p_action = 'reserve' and p->>'kind' is distinct from 'credit' then return null; end if;
  if p_action = 'discard' and not exists (
    select 1 from gentia_fe_cr.documents d where d.id = (p->>'id')::uuid and d.source_kind = 'credit'
  ) then return null; end if;
  return public.gentia_fe_cr_replace_document(p_action,p);
end;
$function$;

-- Extend the authenticated read and draft paths without changing their role checks.
do $migration$
declare
  definition text := replace(pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure), chr(13), '');
  fragment record;
begin
  for fragment in
    select * from (values
      ($old$document_type='03' and state='rejected' and superseded_at is null$old$,
       $new$gentia_fe_cr.supports_replacement(source_kind,document_type) and state='rejected' and superseded_at is null$new$),
      ($old$and p_kind='credit' and d.source_kind=p_kind and d.source_id=p_id and d.document_type='03'$old$,
       $new$and d.source_kind=p_kind and d.source_id=p_id and d.document_type=p_data->>'type'
       and gentia_fe_cr.supports_replacement(d.source_kind,d.document_type) and d.clave ~ '^[0-9]{50}$'$new$),
      ($old$select jsonb_build_object('type',d.document_type,'payload',d.payload,'consecutivo',d.consecutivo,$old$,
       $new$select jsonb_build_object('id',d.id,'providerId',d.provider_id,'clave',d.clave,
     'type',d.document_type,'payload',d.payload,'consecutivo',d.consecutivo,$new$),
      ($old$and gentia_fe_cr.emission_group(d.document_type)=gentia_fe_cr.emission_group(p_data->>'type')
 ) end,$old$,
       $new$and gentia_fe_cr.emission_group(d.document_type)=gentia_fe_cr.emission_group(p_data->>'type')
     and d.superseded_at is null
 ) end,$new$)
    ) as patches(before, after)
  loop
    if length(definition)-length(replace(definition,fragment.before,''))<>length(fragment.before) then
      raise exception 'No se encontró la definición esperada del contexto fiscal.';
    end if;
    definition := replace(definition,fragment.before,fragment.after);
  end loop;
  execute definition;

  definition := pg_get_functiondef('public.gentia_fe_cr_transaction_documents(text,bigint,boolean)'::regprocedure);
  if strpos(definition,$old$eligible and d.document_type='03' and d.state='rejected'$old$)=0 then
    raise exception 'No se encontró la definición esperada del historial fiscal.';
  end if;
  execute replace(definition,$old$eligible and d.document_type='03' and d.state='rejected'$old$,
    $new$eligible and gentia_fe_cr.supports_replacement(d.source_kind,d.document_type) and d.state='rejected'$new$);
end;
$migration$;

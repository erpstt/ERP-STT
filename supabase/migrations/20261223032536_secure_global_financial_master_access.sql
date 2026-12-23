-- P91: authorize the four existing global financial masters without changing
-- role mappings, business rows, constraints, triggers, service rights or defaults.
-- Client identity columns remain GENERATED ALWAYS; they do not need sequence ACL.
do $$
declare t record; rel regclass; identity_kind "char";
begin
  if to_regnamespace('global_financial_master_private') is not null then
    raise exception 'P91 private schema already exists; use the migration history workflow.';
  end if;
  if to_regprocedure('public.app_user_id()') is null
     or to_regprocedure('public.app_active_role_id()') is null
     or to_regprocedure('public.active_subsidiary_id_without_report_context()') is null
     or to_regprocedure('public.security_assert_role_access(text,text)') is null then
    raise exception 'P91 requires the current authenticated session and role boundary.';
  end if;
  for t in select * from (values
    ('account_group','group_id','accounting'),
    ('banks','bank_id','banking'),
    ('payment_methods','payment_method_id','configuration'),
    ('payment_terms','term_id','configuration')
  ) as expected(table_name,id_column,policy_prefix) loop
    rel:=to_regclass('public.'||t.table_name);
    if rel is null or not exists(select 1 from pg_class where oid=rel and relkind='r' and relrowsecurity) then
      raise exception 'P91 expected an existing RLS-enabled master: %',t.table_name;
    end if;
    select attidentity into identity_kind from pg_attribute
      where attrelid=rel and attname=t.id_column and attnum>0 and not attisdropped;
    if identity_kind is distinct from 'a'::"char" then
      raise exception 'P91 requires GENERATED ALWAYS identity: %',t.table_name;
    end if;
    if pg_get_serial_sequence('public.'||t.table_name,t.id_column)
         is distinct from 'public.'||t.table_name||'_'||t.id_column||'_seq' then
      raise exception 'P91 identity sequence differs from the reviewed master: %',t.table_name;
    end if;
    if (select count(*) from pg_policy where polrelid=rel)<>4 or exists(
      select 1 from pg_policy p where p.polrelid=rel and (
        not p.polpermissive or p.polroles<>array['authenticated'::regrole::oid]
        or p.polname<>all(array[t.policy_prefix||'_select',t.policy_prefix||'_insert',t.policy_prefix||'_update',t.policy_prefix||'_delete'])
        or not coalesce(case p.polcmd
          when 'r' then pg_get_expr(p.polqual,p.polrelid)='true' and p.polwithcheck is null
          when 'a' then p.polqual is null and pg_get_expr(p.polwithcheck,p.polrelid)='true'
          when 'w' then pg_get_expr(p.polqual,p.polrelid)='true' and pg_get_expr(p.polwithcheck,p.polrelid)='true'
          when 'd' then pg_get_expr(p.polqual,p.polrelid)='true' and p.polwithcheck is null
          else false end,false)
      )
    ) then
      raise exception 'P91 policies differ from the reviewed metadata: %',t.table_name;
    end if;
  end loop;
end$$;

create schema global_financial_master_private;
revoke all on schema global_financial_master_private from public,anon,authenticated,service_role;
grant usage on schema global_financial_master_private to authenticated;

create function global_financial_master_private.enter(k text,a text)
returns bigint language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
declare u bigint:=public.app_user_id();
        r bigint:=public.app_active_role_id();
        s bigint:=public.active_subsidiary_id_without_report_context();
begin
  if k is null or a is null
     or k not in('accounting:account-groups','banking:banks','configuration:payment-methods','configuration:payment-terms')
     or a not in('view','create','edit','delete') then
    raise exception using errcode='42501',message='Operación de catálogo no autorizada.';
  end if;
  -- app_user_id binds Auth UUID, registered Auth/ERP session and device. Require
  -- the currently assigned role and real selected company, never report claims.
  if auth.uid() is null or u is null or r is null or s is null
     or not exists(select 1 from public.users where user_id=u and is_active)
     or not exists(select 1 from public.user_roles where user_id=u and role_id=r)
     or not exists(select 1 from public.subsidiaries where subsidiary_id=s and is_active)
     or not exists(select 1 from public.user_subsidiaries where user_id=u and subsidiary_id=s) then
    raise exception using errcode='42501',message='Contexto de seguridad no autorizado.';
  end if;
  perform public.security_assert_role_access(k,'view');
  if a<>'view' then perform public.security_assert_role_access(k,a);end if;
  if k='accounting:account-groups' and a='edit' then
    -- Existing UPDATE OF triggers can write accounts even when an echoed group
    -- flag is unchanged. This dependency is deliberately unconditional.
    perform public.security_assert_role_access('accounting:chart-accounts','view');
    perform public.security_assert_role_access('accounting:chart-accounts','edit');
  elsif k='accounting:account-groups' and a='delete' then
    -- The parent FK reparents children using ON DELETE SET NULL. This is a
    -- direct group-edit check; it does not recurse into the chart-edit rule.
    perform public.security_assert_role_access(k,'edit');
  end if;
  return u;
end$$;

create function global_financial_master_private.allowed(k text,a text)
returns boolean language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
begin
  perform global_financial_master_private.enter(k,a);
  return true;
exception when insufficient_privilege then
  return false;
end$$;

revoke all on function global_financial_master_private.enter(text,text),
 global_financial_master_private.allowed(text,text) from public,anon,authenticated,service_role;
grant execute on function global_financial_master_private.allowed(text,text) to authenticated;

do $$
declare t record; all_columns text; write_columns text; action_name text;
begin
  for t in select * from (values
    ('account_group','group_id','accounting','accounting:account-groups',
      array['group_code','group_name','category','level','parent_id','nature','financial_statement','full_ifrs_only','pending_fx_revaluation','is_inactive']),
    ('banks','bank_id','banking','banking:banks',
      array['bank_code','bank_name','country_id']),
    ('payment_methods','payment_method_id','configuration','configuration:payment-methods',
      array['method_name','method_code','category','requires_bank_account','description']),
    ('payment_terms','term_id','configuration','configuration:payment-terms',
      array['term_name','days_due','discount_days','discount_percentage'])
  ) as expected(table_name,id_column,policy_prefix,resource_key,business_columns) loop
    select string_agg(quote_ident(attname),',' order by attnum) into all_columns
      from pg_attribute where attrelid=('public.'||t.table_name)::regclass and attnum>0 and not attisdropped;
    select string_agg(quote_ident(column_name),',' order by position) into write_columns
      from unnest(t.business_columns) with ordinality as columns(column_name,position);
    -- Table-level REVOKE alone would leave independent column ACLs in place.
    execute format('revoke all on table public.%I from public,anon,authenticated',t.table_name);
    execute format('revoke all (%s) on table public.%I from public,anon,authenticated',all_columns,t.table_name);
    execute format('grant select,delete on table public.%I to authenticated',t.table_name);
    execute format('grant insert (%s),update (%s) on table public.%I to authenticated',write_columns,write_columns,t.table_name);
    execute format('revoke all on sequence public.%I from public,anon,authenticated',t.table_name||'_'||t.id_column||'_seq');
    foreach action_name in array array['select','insert','update','delete'] loop
      execute format('drop policy %I on public.%I',t.policy_prefix||'_'||action_name,t.table_name);
    end loop;
    execute format('create policy global_financial_select on public.%I for select to authenticated using((select global_financial_master_private.allowed(%L,''view'')))',t.table_name,t.resource_key);
    execute format('create policy global_financial_insert on public.%I for insert to authenticated with check((select global_financial_master_private.allowed(%L,''create'')))',t.table_name,t.resource_key);
    execute format('create policy global_financial_update on public.%I for update to authenticated using((select global_financial_master_private.allowed(%L,''edit''))) with check((select global_financial_master_private.allowed(%L,''edit'')))',t.table_name,t.resource_key,t.resource_key);
    execute format('create policy global_financial_delete on public.%I for delete to authenticated using((select global_financial_master_private.allowed(%L,''delete'')))',t.table_name,t.resource_key);
  end loop;
end$$;

comment on schema global_financial_master_private is
 'P91: existing global-master permissions and coupled accounting actions, with bound Auth/session/device/role/company context. No new role assignments.';
notify pgrst,'reload schema';

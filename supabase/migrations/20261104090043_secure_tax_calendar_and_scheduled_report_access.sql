-- P154: enforce the existing role/action matrix at the four user RPC boundaries.
-- Keep the four existing OIDs/defaults and nest their exact reviewed bodies.
-- No business rows, role assignments, policies, Storage or worker functions change.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $harden$
declare item record;f record;src text;guard text;marker text;after_f record;execute_roles text[];
begin
 if to_regprocedure('public.security_assert_role_access(text,text)')is null
  or to_regprocedure('public.security_resource_allowed(text,text)')is null then
  raise exception 'P154 requires the existing role/action security boundary';
 end if;
 for item in select * from(values
  ('scheduled_report_manage(text,jsonb)','b746b8d3f20f130ec65f51849d192d00',array['p_action','p'],
   'p_action text, p jsonb DEFAULT ''{}''::jsonb','v',array['authenticated','postgres','service_role']),
  ('tax_obligation_catalog_manage(text,jsonb)','014dd03136238e6fddcc7aac527b9d24',array['p_action','p_payload'],
   'p_action text, p_payload jsonb DEFAULT ''{}''::jsonb','v',array['authenticated','postgres']),
  ('tax_calendar_manage(text,jsonb)','471183b0d31af78d1739adfd702b84fa',array['p_action','p_payload'],
   'p_action text, p_payload jsonb DEFAULT ''{}''::jsonb','v',array['authenticated','postgres']),
  ('tax_calendar_document(uuid)','002a770e047b3a7ded1805f422b7484c',array['p_event_id'],
   'p_event_id uuid','s',array['authenticated','postgres'])
 )v(signature,body_md5,argument_names,arguments,volatility,execute_roles)
 loop
  select p.oid,p.proname,p.prosrc,p.provolatile,p.prosecdef,p.proargnames,p.prorettype,p.proretset,p.proowner,
   p.proisstrict,p.proparallel,p.proleakproof,p.procost,p.prorows,p.prosupport,p.proconfig,p.proacl,
   p.prokind,p.proargmodes,pg_get_function_arguments(p.oid)arguments,l.lanname into strict f
  from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=to_regprocedure('public.'||item.signature);
  src:=replace(f.prosrc,E'\r\n',E'\n');
  if f.lanname<>'plpgsql' or not f.prosecdef or f.proretset or f.prorettype<>'jsonb'::regtype
   or f.prokind<>'f' or f.proargmodes is not null or f.proowner<>'postgres'::regrole
   or f.proargnames is distinct from item.argument_names or f.arguments is distinct from item.arguments
   or f.provolatile::text is distinct from item.volatility or f.proisstrict or f.proparallel<>'u' or f.proleakproof
   or f.procost<>100 or f.prorows<>0 or f.prosupport<>0
   or f.proconfig is distinct from array['search_path=public, pg_temp']
   or md5(src) is distinct from item.body_md5 then
   raise exception 'Reviewed user RPC definition changed: %',item.signature;
  end if;
  select coalesce(array_agg(a.grantee::regrole::text order by a.grantee::regrole::text),array[]::text[])
   into execute_roles from aclexplode(f.proacl)a;
  if execute_roles is distinct from item.execute_roles or exists(
   select 1 from aclexplode(f.proacl)a where a.grantor<>'postgres'::regrole or a.privilege_type<>'EXECUTE' or a.is_grantable
  )then raise exception 'Reviewed user RPC ACL changed: %',item.signature;end if;

  if f.proname='scheduled_report_manage' then
   guard:=$schedule$
    if p_action is null or p_action not in('list','save','toggle','delete') then raise exception using errcode='22023',message='Acción de programación inválida.';end if;
    if p is null or jsonb_typeof(p)<>'object' then raise exception using errcode='22023',message='Datos de programación inválidos.';end if;
    if (p_action='save' and p?'id')or p_action in('toggle','delete') then
     if not(p?'id')or jsonb_typeof(p->'id')not in('string','number')or(p->>'id')!~'^[1-9][0-9]*$' then raise exception using errcode='22023',message='Programación inválida.';end if;
     if length(p->>'id')>16 then raise exception using errcode='22023',message='Programación inválida.';end if;
     if(p->>'id')::numeric>9007199254740991 then raise exception using errcode='22023',message='Programación inválida.';end if;
    end if;
    perform public.security_assert_role_access('reports:scheduled-reports','view');
    if p_action in('save','toggle','delete') then
     perform public.security_assert_role_access('reports:scheduled-reports',case when p_action='delete'then'delete'when p_action='toggle'then'edit'when p?'id'then'edit'else'create'end);
    end if;
   $schedule$;
  elsif f.proname='tax_obligation_catalog_manage' then
   guard:=$catalog$
    if p_action is null or p_action not in('options','calendar-options','list','save','delete','save-template')then raise exception using errcode='22023',message='Acción de configuración tributaria inválida.';end if;
    if p_payload is null or jsonb_typeof(p_payload)<>'object'then raise exception using errcode='22023',message='Datos de configuración tributaria inválidos.';end if;
    if(p_action='save'and p_payload?'id')or p_action='delete'then
     if not(p_payload?'id')or jsonb_typeof(p_payload->'id')is distinct from'string'or(p_payload->>'id')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'then raise exception using errcode='22023',message='Obligación tributaria inválida.';end if;
    end if;
    if p_action='calendar-options'then
     perform public.security_assert_role_access('tax:tax-calendar','view');
    else
     perform public.security_assert_role_access('tax:tax-obligations','view');
     if p_action in('save','delete','save-template')then
      perform public.security_assert_role_access('tax:tax-obligations',case when p_action='delete'then'delete'when p_action='save-template'then'edit'when p_payload?'id'then'edit'else'create'end);
     end if;
    end if;
   $catalog$;
  elsif f.proname='tax_calendar_manage' then
   guard:=$calendar$
    if p_action is null or p_action not in('options','list','get','save','delete','mark-read')then raise exception using errcode='22023',message='Acción de calendario tributario inválida.';end if;
    if p_payload is null or jsonb_typeof(p_payload)<>'object'then raise exception using errcode='22023',message='Datos de calendario tributario inválidos.';end if;
    if(p_action='save'and p_payload?'id')or p_action in('get','delete')then
     if not(p_payload?'id')or jsonb_typeof(p_payload->'id')is distinct from'string'or(p_payload->>'id')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'then raise exception using errcode='22023',message='Obligación tributaria inválida.';end if;
    end if;
    perform public.security_assert_role_access('tax:tax-calendar','view');
    if p_action='delete'then perform public.security_assert_role_access('tax:tax-calendar','delete');end if;
    if p_action='save'and not(public.security_resource_allowed('tax:tax-calendar','create')or public.security_resource_allowed('tax:tax-calendar','edit'))then
     raise exception using errcode='42501',message='El rol activo no tiene permiso para guardar obligaciones tributarias.';
    end if;
   $calendar$;
   -- P102 preallocates a UUID for new upload paths. The original SELECT FOR
   -- UPDATE determines creation/editing, including UUIDs supplied by the caller.
   -- Before this point the save branch has only identity/permission predicates,
   -- UUID generation and this row lookup/lock; no business DML or write helper.
   -- Place the exact action check here to avoid a second lookup or TOCTOU change.
   marker:='found_event:=found;';
   if position(marker in src)=0 or position(marker in substr(src,position(marker in src)+length(marker)))>0 then raise exception 'Reviewed calendar save boundary changed';end if;
   src:=replace(src,marker,marker||E'\n  perform public.security_assert_role_access(''tax:tax-calendar'',case when found_event then ''edit'' else ''create'' end);');
  else
   guard:=$document$perform public.security_assert_role_access('tax:tax-calendar','view');$document$;
  end if;

  src:='begin '||guard||E'\n'||trim(src)||case when right(trim(src),1)=';'then''else';'end||E'\nend';
  execute format('create or replace function public.%s returns jsonb language plpgsql %s security definer called on null input parallel unsafe cost 100 not leakproof set search_path=pg_catalog,public,pg_temp as %L',
   (select proname||'('||pg_get_function_arguments(oid)||')'from pg_proc where oid=f.oid),
   case f.provolatile when's' then'stable'when'i'then'immutable'else'volatile'end,src);
  select p.oid,p.proname,p.provolatile,p.prosecdef,p.proargnames,p.prorettype,p.proretset,p.proowner,
   p.proisstrict,p.proparallel,p.proleakproof,p.procost,p.prorows,p.prosupport,p.proconfig,p.proacl,
   p.prokind,p.proargmodes,pg_get_function_arguments(p.oid)arguments,l.lanname into strict after_f
   from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=f.oid;
  if row(after_f.oid,after_f.proname,after_f.provolatile,after_f.prosecdef,after_f.proargnames,after_f.prorettype,
    after_f.proretset,after_f.proowner,after_f.proisstrict,after_f.proparallel,after_f.proleakproof,after_f.procost,
    after_f.prorows,after_f.prosupport,after_f.proacl,after_f.prokind,after_f.proargmodes,after_f.arguments,after_f.lanname)
   is distinct from row(f.oid,f.proname,f.provolatile,f.prosecdef,f.proargnames,f.prorettype,
    f.proretset,f.proowner,f.proisstrict,f.proparallel,f.proleakproof,f.procost,
    f.prorows,f.prosupport,f.proacl,f.prokind,f.proargmodes,f.arguments,f.lanname)
   or after_f.proconfig is distinct from array['search_path=pg_catalog, public, pg_temp'] then
   raise exception 'User RPC header was not preserved: %',item.signature;
  end if;
  execute 'revoke all on function public.'||item.signature||' from public,anon,service_role';
  execute 'grant execute on function public.'||item.signature||' to authenticated';
  if has_function_privilege('anon',f.oid,'EXECUTE')or has_function_privilege('service_role',f.oid,'EXECUTE')or not has_function_privilege('authenticated',f.oid,'EXECUTE')then
   raise exception 'Unexpected effective user RPC privileges: %',item.signature;
  end if;
  select coalesce(array_agg(a.grantee::regrole::text order by a.grantee::regrole::text),array[]::text[])
   into execute_roles from aclexplode((select proacl from pg_proc where oid=f.oid))a;
  if execute_roles is distinct from array['authenticated','postgres'] or exists(
   select 1 from aclexplode((select proacl from pg_proc where oid=f.oid))a
    where a.grantor<>'postgres'::regrole or a.privilege_type<>'EXECUTE' or a.is_grantable
  )then raise exception 'Unexpected exact user RPC ACL: %',item.signature;end if;
 end loop;
end$harden$;

notify pgrst,'reload schema';

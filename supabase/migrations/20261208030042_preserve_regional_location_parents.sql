-- An existing regional root is an organizational label, not a posting location.
set local lock_timeout = '5s';

create function organization_master_private.regional_location_name(p_location_id bigint)
returns text
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select l.name
  from public.locations l
  where l.location_id = p_location_id
    and l.parent_id is null
    and l.country_id is null
    and l.subsidiary_id is null
    and not exists (
      select 1 from public.location_subsidiaries link where link.location_id = l.location_id
    );
$$;

revoke all on function organization_master_private.regional_location_name(bigint)
  from public, anon, authenticated, service_role;

do $$
declare
  saver text := pg_get_functiondef(coalesce(
    to_regprocedure('organization_master_private.save_organization_master(text,jsonb,bigint)'),
    to_regprocedure('public.save_organization_master(text,jsonb,bigint)')
  ));
  dto text := pg_get_functiondef('organization_master_private.dto(text,bigint)'::regprocedure);
  parent_check_start constant text := 'if parentrow is null or ';
  parent_check_end constant text := $match$or(p_catalog='locations'and parentrow->>'country_id'is distinct from data->>'country_id')then$match$;
  dto_start constant text := $match$return r||jsonb_build_object('subsidiary_ids',$match$;
begin
  if saver is null
    or length(saver) - length(replace(saver,parent_check_start,'')) <> length(parent_check_start)
    or length(saver) - length(replace(saver,parent_check_end,'')) <> length(parent_check_end)
    or length(dto) - length(replace(dto,dto_start,'')) <> length(dto_start) then
    raise exception 'La estructura de ubicaciones no coincide con la versión esperada.';
  end if;

  -- A saved regional parent may remain in place. A different parent still needs full scoped validation.
  saver := replace(saver,parent_check_start,$replacement$if parentrow is null or (
   not (
     p_catalog='locations' and p_id is not null
     and oldrow->>'parent_id' is not distinct from parent::text
     and oldrow->>'country_id' is not distinct from data->>'country_id'
     and organization_master_private.regional_location_name(parent) is not null
   ) and (
     $replacement$);
  execute replace(saver,parent_check_end,$replacement$or(p_catalog='locations'and parentrow->>'country_id'is distinct from data->>'country_id')
   )
 ) then$replacement$);

  execute replace(dto,dto_start,$replacement$return r || case when k='locations' then jsonb_strip_nulls(jsonb_build_object(
    '_regional_parent_name',organization_master_private.regional_location_name((r->>'parent_id')::bigint)
  )) else '{}'::jsonb end || jsonb_build_object('subsidiary_ids',$replacement$);
end $$;

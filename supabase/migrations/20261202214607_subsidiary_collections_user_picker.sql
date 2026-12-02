set local lock_timeout='5s';set local statement_timeout='30s';
alter table public.subsidiaries add column collections_contact_user_id bigint references public.users(user_id);
comment on column public.subsidiaries.collections_contact_user_id is 'Usuario encargado de Cobros, seleccionado del directorio autorizado de la subsidiaria.';
do $$declare definition text;marker text;validation text;begin
 definition:=pg_get_functiondef('organization_master_private.meta(text)'::regprocedure);
 marker:='(''subsidiaries'',''subsidiaries'',''subsidiary_id'',null,array[';
 if array_length(string_to_array(definition,marker),1)<>2 or position('collections_contact_user_id'in definition)>0 then raise exception 'La definición de subsidiarias cambió; revise la migración.';end if;
 execute replace(definition,marker,marker||'''collections_contact_user_id'',');
 definition:=pg_get_functiondef('company_master_private.save(text,jsonb,bigint)'::regprocedure);
 marker:=' if nullif(data->>''name'','''')is null or length(data->>''name'')>250';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'La validación de subsidiarias cambió; revise la migración.';end if;
 validation:=$validation$
 if k='subsidiaries' then
  declare contact_id bigint:=nullif(data->>'collections_contact_user_id','')::bigint;contact_name text;
  begin
   if contact_id is not null then
    if id is null then raise exception using errcode='22023',message='Primero guarde la subsidiaria y asigne el acceso del usuario encargado de Cobros.';end if;
    if contact_id is distinct from nullif(oldrow->>'collections_contact_user_id','')::bigint then
     select coalesce(nullif(btrim(concat_ws(' ',u.first_name,u.last_name)),''),u.email) into contact_name from public.users u join public.user_subsidiaries us using(user_id) where u.user_id=contact_id and u.is_active and us.subsidiary_id=save.id;
     if contact_name is null then raise exception using errcode='42501',message='Seleccione un usuario activo con acceso a esta subsidiaria para Cobros.';end if;
     data:=data||jsonb_build_object('collections_contact_name',contact_name);
    else data:=data||jsonb_build_object('collections_contact_name',oldrow->'collections_contact_name');end if;
   elsif oldrow->>'collections_contact_user_id' is not null or data->>'collections_contact_name' is null then
    data:=data||jsonb_build_object('collections_contact_name',null);
   elsif data->>'collections_contact_name' is distinct from oldrow->>'collections_contact_name' then
    raise exception using errcode='22023',message='Seleccione al encargado de Cobros de la lista de usuarios.';
   end if;
  end;
 end if;
$validation$;
 execute replace(definition,marker,validation||marker);
end$$;
notify pgrst,'reload schema';

-- Optional business contact for Collections; existing company permissions,
-- revisions and read/write entry points remain in force.
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table public.subsidiaries
 add column collections_contact_name text,
 add column collections_contact_phone text,
 add constraint subsidiaries_collections_contact_name_check check(collections_contact_name is null or(length(btrim(collections_contact_name)) between 1 and 250 and collections_contact_name!~'[[:cntrl:]]')),
 add constraint subsidiaries_collections_contact_phone_check check(collections_contact_phone is null or(length(btrim(collections_contact_phone)) between 1 and 80 and collections_contact_phone!~'[[:cntrl:]]'));
comment on column public.subsidiaries.collections_contact_name is 'Nombre de la persona encargada del departamento de Cobros.';
comment on column public.subsidiaries.collections_contact_phone is 'Teléfono de contacto de Cobros; admite código de país y extensión.';
do $$
declare definition text:=pg_get_functiondef('organization_master_private.meta(text)'::regprocedure);
 marker text:='(''subsidiaries'',''subsidiaries'',''subsidiary_id'',null,array[';
begin
 if array_length(string_to_array(definition,marker),1)<>2 or position('collections_contact_'in definition)>0 then raise exception 'La definición de subsidiarias cambió; revise la migración.';end if;
 execute replace(definition,marker,marker||'''collections_contact_name'',''collections_contact_phone'',');
end$$;
notify pgrst,'reload schema';

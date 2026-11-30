-- Separate travel applications from bank payments without removing current access.
do $patch$
declare item record;definition text;source text;
begin
 for item in select * from(values
 ('public.travel_application_options()','92a4924cdd94750c0344c19f16352767'),
 ('public.travel_application_invoices(jsonb)','711af2d14e636abbeb4c6396d1536e61'),
 ('public.save_travel_application(jsonb)','8448ac6d74ebc89ed6dbaa41194d5b24')
 )v(signature,body_md5)loop
  select prosrc,pg_get_functiondef(oid)into source,definition from pg_proc where oid=to_regprocedure(item.signature);
  if md5(replace(source,E'\r\n',E'\n'))is distinct from item.body_md5 then raise exception 'Travel function changed: %',item.signature;end if;
  definition:=replace(definition,'supplier_payment_private.access(''view'')','asset_posting_private.access(''purchasing:travel-applications'',''view'')');
  definition:=replace(definition,'supplier_payment_private.access(''create'')','asset_posting_private.access(''purchasing:travel-applications'',''create'')');
  definition:=replace(definition,'''purchasing:supplier-payments''','''purchasing:travel-applications''');
  execute definition;
 end loop;
end $patch$;

insert into public.role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)
select role_id,'purchasing:travel-applications',can_view,can_view and can_create,false,false
from public.role_access_matrix where resource_key='purchasing:supplier-payments'
on conflict(role_id,resource_key)do nothing;

do $grant$
declare target bigint;
begin
 select role_id into strict target from public.roles where role_name='Contador de Subsidiaria';
 insert into public.role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)
 values(target,'purchasing:travel-applications',true,true,false,false)
 on conflict(role_id,resource_key)do update set can_view=true,can_create=true,can_edit=false,can_delete=false,updated_at=now();
end $grant$;
notify pgrst,'reload schema';

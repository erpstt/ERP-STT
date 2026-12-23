-- Exact current registered-role authorization helper. Synthetic fixture only.
CREATE OR REPLACE FUNCTION public.security_assert_role_access(p_resource_key text, p_action text DEFAULT 'view'::text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare allowed boolean:=false;
begin
 if p_resource_key in('security:users','security:roles','security:user-roles','security:user-subsidiaries','security:permissions','security:role-permissions','security:role-access-matrix')then perform access_admin_private.access(substr(p_resource_key,10),p_action);return;end if;
 if public.app_is_admin()then return;end if;
 if p_action not in('view','create','edit','delete')then raise exception'La acción solicitada no es válida.';end if;
 select exists(select 1 from public.role_access_matrix m where m.role_id=public.app_active_role_id()and(
    false  or(m.resource_key=p_resource_key and case p_action when'view'then m.can_view when'create'then m.can_create when'edit'then m.can_edit else m.can_delete end)
 ))into allowed;
 if not allowed then raise exception using errcode='42501',message='El rol activo no tiene permiso para realizar esta acción.';end if;
end$function$;

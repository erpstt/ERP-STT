-- Reproduce the original production metadata, rather than granting all UI
-- actions in the browser fixture and masking a server-options regression.
create function public.security_resource_allowed(p_resource text,p_action text)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform public.security_assert_role_access(p_resource,'view');
 perform public.security_assert_role_access(p_resource,p_action);return true;
exception when insufficient_privilege then return false;
end$$;
create or replace function public.bank_transfer_options()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform bank_transfer_private.assert_access('view');
 return bank_transfer_private.bank_transfer_options()||jsonb_build_object('access',jsonb_build_object(
 'canView',public.security_resource_allowed('banking:bank-transfers','view'),
 'canCreate',public.security_resource_allowed('banking:bank-transfers','create'),'canEdit',false,'canDelete',false));
end$$;

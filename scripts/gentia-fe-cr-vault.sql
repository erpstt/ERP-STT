-- Existing service_role Vault grants are sufficient. This RPC does not elevate privileges.
create function public.gentia_fe_cr_vault_credentials(p_subsidiary_id bigint)
returns jsonb
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_object_agg(
    case when name = 'facturaencr_sandbox_' || p_subsidiary_id || '_api_key' then 'key' else 'secret' end,
    decrypted_secret
  ), '{}'::jsonb)
  from vault.decrypted_secrets
  where p_subsidiary_id > 0
    and name in (
      'facturaencr_sandbox_' || p_subsidiary_id || '_api_key',
      'facturaencr_sandbox_' || p_subsidiary_id || '_api_secret'
    );
$$;

revoke all on function public.gentia_fe_cr_vault_credentials(bigint) from public, anon, authenticated;
grant execute on function public.gentia_fe_cr_vault_credentials(bigint) to service_role;

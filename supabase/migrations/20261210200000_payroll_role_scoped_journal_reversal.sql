create table journal_entry_private.reversal_role_types(
 role_id bigint not null references public.roles(role_id),
 abbreviation text not null check(abbreviation in('ASI_DIA','ASI_NOM','ASI_LIQ','ASI_UTI')),
 primary key(role_id,abbreviation)
);
alter table journal_entry_private.reversal_role_types enable row level security;
revoke all on journal_entry_private.reversal_role_types from public,anon,authenticated,service_role;
do $$ declare rid bigint;pid bigint;begin
 select role_id into strict rid from public.roles where role_name='Nominas HRO - PPO';
 select permission_id into strict pid from public.permissions where code='accounting:journal:reverse';
 insert into journal_entry_private.reversal_role_types(role_id,abbreviation) select rid,t from unnest(array['ASI_NOM','ASI_LIQ','ASI_UTI'])t;
 insert into public.role_permissions(role_id,permission_id) select rid,pid where not exists(select 1 from public.role_permissions where role_id=rid and permission_id=pid);
end $$;

create or replace function public.reverse_journal_entry(target_journal_id bigint)
returns bigint language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;r public.journal;rid bigint;
begin
 sid:=journal_entry_private.assert_access('edit');rid:=public.app_active_role_id();
 if not exists(select 1 from public.user_roles ur join public.role_permissions rp using(role_id)
   join public.permissions p using(permission_id) where ur.user_id=public.app_user_id()
   and ur.role_id=rid and p.code='accounting:journal:reverse') then
  raise exception using errcode='42501',message='El rol activo no tiene permiso técnico para reversar asientos.';
 end if;
 select * into r from public.journal where journal_id=target_journal_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='El asiento no está disponible en la subsidiaria activa.';end if;
 if exists(select 1 from journal_entry_private.reversal_role_types s where s.role_id=rid)
 and not exists(select 1 from journal_entry_private.reversal_role_types s join public.transaction_types t on t.abbreviation=s.abbreviation where s.role_id=rid and t.name=r.journal_type) then
  raise exception using errcode='42501',message='Este rol solo puede anular asientos de Nóminas, Liquidación o Utilidades.';
 end if;
 if r.status is distinct from 'CONTABILIZADO' or not exists(select 1 from public.transaction_types t
   where t.name=r.journal_type and t.abbreviation in('ASI_DIA','ASI_NOM','ASI_LIQ','ASI_UTI')) then
  raise exception using errcode='55000',message='Utilice el proceso de origen para reversar pendientes, asientos automáticos o tipos históricos no identificados.';
 end if;
 if not exists(select 1 from public.fiscal_periods f where f.fiscal_period_id=r.fiscal_period_id and f.subsidiary_id=sid
   and not coalesce(f.is_closed,false) and not coalesce(f.gl_closed,false) and not coalesce(f.is_inactive,false)) then
  raise exception using errcode='55000',message='El período original del asiento está cerrado o inactivo.';
 end if;
 return journal_entry_private.reverse_journal_entry(target_journal_id);
end $$;

create function public.journal_reversal_allowed_types() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;rid bigint;result jsonb;
begin
 sid:=journal_entry_private.assert_access('view');rid:=public.app_active_role_id();
 if not exists(select 1 from public.user_roles ur join public.role_permissions rp using(role_id) join public.permissions p using(permission_id)
 where ur.user_id=public.app_user_id() and ur.role_id=rid and p.code='accounting:journal:reverse') then return '[]'::jsonb;end if;
 select coalesce(jsonb_agg(t.name),'[]'::jsonb) into result from public.transaction_types t
 where t.abbreviation in('ASI_DIA','ASI_NOM','ASI_LIQ','ASI_UTI') and
 (not exists(select 1 from journal_entry_private.reversal_role_types s where s.role_id=rid)
 or exists(select 1 from journal_entry_private.reversal_role_types s where s.role_id=rid and s.abbreviation=t.abbreviation));
 return result;
end $$;
revoke all on function public.journal_reversal_allowed_types() from public,anon,service_role;
grant execute on function public.journal_reversal_allowed_types() to authenticated;
notify pgrst,'reload schema';

create or replace function statement_access_private.visible_journal_ids()
returns setof bigint language plpgsql stable security definer
set search_path to pg_catalog, public, pg_temp
as $function$
declare resource text; sid bigint;
begin
 if auth.uid() is null then return; end if;
 if public.app_is_admin() then resource:='accounting:journals';
 else select m.resource_key into resource from public.role_access_matrix m
 where m.role_id=public.app_active_role_id() and m.can_view
 and m.resource_key in('accounting:journals','accounting:journal-lines','reports:accounting-reports') limit 1; end if;
 if resource is null then return; end if;
 sid:=report_template_private.enter(resource,'view');
 return query select h.journal_id from public.journal h where h.subsidiary_id=sid;
exception when insufficient_privilege then return;
end $function$;
revoke all on function statement_access_private.visible_journal_ids() from public,anon;
grant execute on function statement_access_private.visible_journal_ids() to authenticated;
alter policy company_select on public.journal_line
using (journal_id in (select statement_access_private.visible_journal_ids()));

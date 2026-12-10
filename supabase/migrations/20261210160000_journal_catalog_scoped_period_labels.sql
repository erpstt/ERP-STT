create or replace function public.journal_catalog_period_labels()
returns table(fiscal_period_id bigint,period_name text)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp
as $$
declare sid bigint;
begin
 sid:=report_template_private.enter('accounting:journals','view');
 return query select p.fiscal_period_id,p.period_name::text from public.fiscal_periods p
 where exists(select 1 from public.journal j where j.subsidiary_id=sid and j.fiscal_period_id=p.fiscal_period_id)
 order by p.fiscal_period_id;
end $$;
revoke all on function public.journal_catalog_period_labels() from public,anon;
grant execute on function public.journal_catalog_period_labels() to authenticated;

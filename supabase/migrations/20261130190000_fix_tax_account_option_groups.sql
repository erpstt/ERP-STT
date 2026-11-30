-- Supply the account group required by existing tax-type selectors.
-- Preserve the reviewed function's authorization, scope, volatility and ACL.
set local lock_timeout='5s';
do $fix$
declare definition text; source text;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid='public.tax_catalog_options(text)'::regprocedure;
 if md5(source)<>'5d1995fcabff2ef23d4a7630426af7eb' then raise exception 'Tax options definition changed';end if;
 definition:=replace(definition,'to_jsonb(a)||jsonb_build_object(''subsidiary_ids''','to_jsonb(a)||jsonb_build_object(''account_group_code'',(select g.group_code from public.account_group g where g.group_id=a.account_group_id),''subsidiary_ids''');
 if position('''account_group_code''' in definition)=0 then raise exception 'Account projection not found';end if;
 execute definition;
end $fix$;
notify pgrst,'reload schema';


-- Filter by the payable account stored on each invoice; preserve existing scope and permissions.
create function supplier_payment_private.travel_payable_accounts(sid bigint)returns setof bigint
language sql stable set search_path=pg_catalog,public,pg_temp as $$
 select a.account_id from public.chart_accounts a join public.account_group g on g.group_id=a.account_group_id
 where g.group_code='211' and a.category='Pasivo' and a.level=4 and a.accepts_entries and not a.is_inactive
 and exists(select 1 from public.account_subsidiaries x where x.account_id=a.account_id and x.subsidiary_id=sid and x.is_active)
$$;
revoke all on function supplier_payment_private.travel_payable_accounts(bigint)from public,anon,authenticated,service_role;

do $patch$
declare item record;definition text;source text;needle text;replacement text;
begin
 for item in select * from(values
 ('public.travel_application_options()','5604dfb0515459f97571e772ad1910df'),
 ('public.travel_application_invoices(jsonb)','8aa717f83d5a7714ebeb8d1154f767bc'),
 ('public.save_travel_application(jsonb)','976d3772892cfab9326582f7a2c26185')
 )v(signature,body_md5)loop
  select prosrc,pg_get_functiondef(oid)into source,definition from pg_proc where oid=to_regprocedure(item.signature);
  if md5(replace(source,E'\r\n',E'\n'))is distinct from item.body_md5 then raise exception 'Travel function changed: %',item.signature;end if;
  if item.signature='public.travel_application_options()'then
   needle:='''accounts'',coalesce';
   replacement:=$sql$'payableAccounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.account_id,'name',a.account_number||' · '||a.account_name)order by a.account_number)from public.chart_accounts a where a.account_id in(select supplier_payment_private.travel_payable_accounts(sid))),'[]'),
 'accounts',coalesce$sql$;
  elsif item.signature='public.travel_application_invoices(jsonb)'then
   needle:='and i.currency_id=(p->>''currency_id'')::bigint';
   replacement:=needle||' and(nullif(p->>''payable_account_id'','''')is null or i.payable_account_id=(p->>''payable_account_id'')::bigint)';
  else
   needle:='  perform public.ensure_supplier_invoice_payable_account(i.invoice_id);';
   replacement:=$sql$  if nullif(p->>'payable_account_id','')is not null and(
    (p->>'payable_account_id')::bigint not in(select supplier_payment_private.travel_payable_accounts(sid))
    or i.payable_account_id is distinct from(p->>'payable_account_id')::bigint)then
    raise exception using errcode='22023',message='La factura no corresponde a la cuenta por pagar seleccionada.';
   end if;
$sql$||needle;
  end if;
  if position(needle in definition)=0 then raise exception 'Travel patch target missing: %',item.signature;end if;
  execute replace(definition,needle,replacement);
 end loop;
end $patch$;
notify pgrst,'reload schema';

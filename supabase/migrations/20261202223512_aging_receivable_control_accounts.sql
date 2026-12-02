set local lock_timeout='5s';set local statement_timeout='30s';
-- Match the posting resolver's standard/intercompany accounts and preserve any
-- explicit historical receivable account stored on this company's invoices.
-- Do not infer control accounts from names: allowances, factoring and other
-- receivables are separate balances, even if their labels contain "por cobrar".
create function report_delivery_private.receivable_control_account_ids(p_sid bigint)
returns table(account_id bigint)language sql stable security invoker
set search_path=pg_catalog,public,pg_temp as $$
 select account.account_id from public.chart_accounts account
 where account.account_number in('113001','113002')
 union
 select invoice.receivable_account_id from public.invoice invoice
 where invoice.subsidiary_id=p_sid and invoice.receivable_account_id is not null
$$;
revoke all on function report_delivery_private.receivable_control_account_ids(bigint)from public,anon,authenticated,service_role;
comment on function report_delivery_private.receivable_control_account_ids(bigint)is 'Internal customer receivable control accounts, including historical invoice assignments. Read-only; not an API endpoint.';
do $$declare signature text;definition text;matches integer;pattern text:=$pattern$lower\(account\.account_name\)like'%cuenta%por cobrar%'[[:space:]]+or lower\(account\.account_name\)like'%clientes por cobrar%'$pattern$;begin
 foreach signature in array array['public.run_aging_report_before_original_currency_reconciliation(text,jsonb)','report_delivery_private.run_aging_report_before_original_currency_reconciliation(text,jsonb)','public.aging_original_currency_breakdown(text,jsonb,boolean)']loop
  definition:=pg_get_functiondef(signature::regprocedure);
  select count(*)into matches from regexp_matches(definition,pattern,'g');
  if matches<>1 then raise exception 'Cambió la selección de cuentas del reporte %; revise la migración.',signature;end if;
  execute regexp_replace(definition,pattern,'account.account_id in(select control.account_id from report_delivery_private.receivable_control_account_ids(sid)control)','g');
 end loop;
end$$;
notify pgrst,'reload schema';

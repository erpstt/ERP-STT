create or replace function payment_request_private.pr_allowed_account(p_id bigint)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $f$
 select exists(select 1 from chart_accounts a join account_subsidiaries s using(account_id)
 where a.account_id=p_id and s.subsidiary_id=pr_access() and s.is_active
 and (a.category in('Activo','Pasivo')or(a.category in('Costo','Gasto')and a.payment_request_enabled))
 and a.accepts_entries and not a.is_inactive
 and not exists(select 1 from bank_account b where b.account_id=a.account_id)
 and not exists(select 1 from cashbox b where b.account_id=a.account_id)
 and a.account_number!~'^(1102|1105|2105)'
 and a.account_name!~*'banc|caja|efectivo|cash|control.*(clientes?|proveedores?|cxc|cxp)'
 and (
  a.account_name!~*'cuentas? .*por (cobrar|pagar)|cxc|cxp|receivable|payable'
  or (a.account_number~'^115[0-9]+$' and a.category='Activo'
   and a.account_name!~*'control|cuentas? .*por (cobrar|pagar).*(clientes?|proveedores?)|cxc|cxp|trade receivable|trade payable')
 )
 and not exists(with recursive ancestors as(
 select g.group_id,g.parent_id,g.group_code,g.group_name from account_group g where g.group_id=a.account_group_id
 union select g.group_id,g.parent_id,g.group_code,g.group_name from account_group g join ancestors p on g.group_id=p.parent_id)
 select 1 from ancestors where group_code~'^(1102|1105|2105)' or group_name~*'banc|caja|efectivo|cash'
 or(group_name~*'cuentas? .*por (cobrar|pagar)|cxc|cxp|receivable|payable'
 and not(a.account_number~'^115[0-9]+$' and a.category='Activo' and group_code='115'
 and group_name!~*'control|clientes?|proveedores?|cxc|cxp|trade receivable|trade payable'))))
$f$;

-- Match the bank reports: signed native bank movements through the cheque date.
-- The cached current balance continues to include all dates and is never rewritten here.
set local lock_timeout='5s';
set local statement_timeout='30s';
create function bank_check_private.balance_at_date(p_account bigint,p_date date,p_exclude_transaction bigint default null)
returns numeric language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(sum(bt.amount),0) from public.bank_transaction bt
 where bt.bank_account_id=p_account and bt.tran_date<=p_date
 and (p_exclude_transaction is null or bt.transaction_id is distinct from p_exclude_transaction)
$$;
revoke all on function bank_check_private.balance_at_date(bigint,date,bigint) from public,anon,authenticated,service_role;

create function public.bank_check_options_at_date(p_date date)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;
begin
 perform bank_check_private.assert_access('view');
 if p_date is null or not isfinite(p_date) then raise exception using errcode='22023',message='Indique una fecha válida para el egreso.';end if;
 result:=public.bank_check_options();
 return result || jsonb_build_object('balanceDate',p_date,'accounts',coalesce((
  select jsonb_agg(a || jsonb_build_object('balance',bank_check_private.balance_at_date((a->>'id')::bigint,p_date)) order by ord)
  from jsonb_array_elements(result->'accounts') with ordinality rows(a,ord)
 ),'[]'::jsonb));
end$$;
revoke all on function public.bank_check_options_at_date(date) from public,anon,service_role;
grant execute on function public.bank_check_options_at_date(date) to authenticated;

-- Replace both guards, including the legacy posting engine called by payment requests.
-- Keep the existing account row locks, scope checks, closed-period and reconciliation rules.
do $$declare body text;changed text;
begin
 body:=pg_get_functiondef('bank_check_private.validate_payload(jsonb,bigint,public.bank_check)'::regprocedure);
 changed:=replace(body,
  'ba.balance is null or ba.balance::text in(''NaN'',''Infinity'',''-Infinity'') or total>ba.balance+(case when p_old.bank_account_id=ba.bank_account_id then p_old.amount else 0 end)',
  'bank_check_private.balance_at_date(ba.bank_account_id,(p_payload->>''payment_date'')::date,p_old.transaction_id)::text in(''NaN'',''Infinity'',''-Infinity'') or total>bank_check_private.balance_at_date(ba.bank_account_id,(p_payload->>''payment_date'')::date,p_old.transaction_id)');
 if changed=body then raise exception 'Unexpected secured check balance guard';end if;
 execute replace(changed,'La cuenta de destino del egreso no dispone de saldo suficiente.','El importe supera el saldo disponible a la fecha del egreso.');
 body:=pg_get_functiondef('bank_check_private.save_bank_check_transfer_without_tax_agency(jsonb,bigint)'::regprocedure);
 changed:=replace(body,'ba.balance<total','bank_check_private.balance_at_date(ba.bank_account_id,d)<total');
 if changed=body then raise exception 'Unexpected create check balance guard';end if;
 body:=changed;
 changed:=replace(body,'ba.balance+(case when ba.bank_account_id=old.bank_account_id then old.amount else 0 end)<total',
  'bank_check_private.balance_at_date(ba.bank_account_id,d,old.transaction_id)<total');
 if changed=body then raise exception 'Unexpected edit check balance guard';end if;
 changed:=replace(changed,'round(ba.balance,2),round(total,2)','round(bank_check_private.balance_at_date(ba.bank_account_id,d),2),round(total,2)');
 execute changed;
end$$;
notify pgrst,'reload schema';

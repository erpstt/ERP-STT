-- Current production private writer captured by a read-only preflight.
CREATE OR REPLACE FUNCTION reconciliation_private.ensure_open_bank_reconciliation(p_bank_account_id bigint, p_cutoff date)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare period_key bigint;reconciliation_key bigint;current_status text;
begin perform reconciliation_private.bank_scope(p_bank_account_id,p_cutoff,true);
 if not exists(select 1 from bank_account ba join user_subsidiaries u using(subsidiary_id)where ba.bank_account_id=p_bank_account_id and u.user_id=app_user_id())then raise exception'No tiene acceso a la cuenta bancaria seleccionada.';end if;
 select fp.fiscal_period_id into period_key from bank_account ba join fiscal_periods fp on fp.subsidiary_id=ba.subsidiary_id and p_cutoff between fp.start_date and fp.end_date where ba.bank_account_id=p_bank_account_id order by fp.start_date desc limit 1;
 if period_key is null then raise exception'No existe un período fiscal para la fecha de conciliación seleccionada.';end if;
 select reconciliation_id,status into reconciliation_key,current_status from bank_reconciliation where bank_account_id=p_bank_account_id and fiscal_period_id=period_key for update;
 if current_status='CERRADA'then raise exception'La conciliación de esta cuenta para el período seleccionado ya está cerrada.';end if;
 if reconciliation_key is null then
  insert into bank_reconciliation(reconciliation_date,bank_account_id,fiscal_period_id,status)values(p_cutoff,p_bank_account_id,period_key,'ABIERTA')returning reconciliation_id into reconciliation_key;
 else
  update bank_reconciliation set reconciliation_date=p_cutoff where reconciliation_id=reconciliation_key;
 end if;
 return reconciliation_key;
end$function$;
revoke all on function reconciliation_private.ensure_open_bank_reconciliation(bigint,date)from public,anon,authenticated,service_role;

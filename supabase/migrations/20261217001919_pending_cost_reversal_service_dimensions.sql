set local lock_timeout='5s';
do $patch$declare d text;
old_columns text:='related_company_id,original_currency_id,historical_exchange_rate)';
old_values text:=$old$(l->>'historical_exchange_rate')::numeric);$old$;
begin
 d:=pg_get_functiondef('public.reverse_pending_cost_journal(bigint,jsonb)'::regprocedure);
 if position(old_columns in d)=0 or position(old_values in d)=0 then raise exception 'Unexpected cost reversal line writer';end if;
 d:=replace(d,old_columns,'related_company_id,original_currency_id,historical_exchange_rate,service_month,service_country_id)');
 d:=replace(d,old_values,$new$(l->>'historical_exchange_rate')::numeric,l->>'service_month',(l->>'service_country_id')::bigint);$new$);
 execute d;
end $patch$;

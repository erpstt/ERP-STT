-- Exact current helper definitions captured from pg_catalog only on 2026-12-23.
-- Synthetic test fixture: no production rows, credentials or live execution.
CREATE OR REPLACE FUNCTION public.consolidation_holding_subsidiary_id()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select s.subsidiary_id
  from subsidiaries s
  join currencies c on c.currency_id=s.currency_id and c.currency_code='USD'
  where s.is_active
    and regexp_replace(lower(s.name),'[^a-z0-9]','','g') like '%sttgroup%latinamerican%'
  order by s.subsidiary_id
  limit 1
$function$;

CREATE OR REPLACE FUNCTION public.consolidation_translation_adjustment(p_holding bigint, p_period character varying, p_from bigint, p_to bigint, p_assets numeric, p_liabilities numeric, p_equity numeric, p_period_result numeric)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select round(p_assets*r.closing_rate-p_liabilities*r.closing_rate-p_equity*r.historical_rate-p_period_result*r.average_rate,2)
 from consolidated_exchange_rates r where r.holding_subsidiary_id=p_holding and r.period=p_period and r.from_currency_id=p_from and r.to_currency_id=p_to
$function$;

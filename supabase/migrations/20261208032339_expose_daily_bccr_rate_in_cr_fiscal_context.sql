-- Reuse the BCCR rate already ingested by Gentia for the authorized invoice date.
set local lock_timeout = '5s';

do $$
declare
  definition text := pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure);
  marker constant text := $marker$'currency',(select currency_code from public.currencies where currency_id=source.currency_id),$marker$;
begin
  if length(definition) - length(replace(definition,marker,'')) <> length(marker) then
    raise exception 'No se encontró el contexto fiscal esperado.';
  end if;

  execute replace(definition,marker,marker || $rate$
 'bccrSellRate',case when p_data->>'type' in ('01','04','08','09') then (
   select r.spot_rate
   from public.exchange_rates r
   join public.currencies origin on origin.currency_id=r.from_currency_id and origin.currency_code='USD'
   join public.currencies target on target.currency_id=r.to_currency_id and target.currency_code='CRC'
   where r.from_currency_id=source.currency_id and r.effective_date=source.date
     and r.spot_rate>0 and coalesce(r.updated_actor_type,r.actor_type)='SYSTEM_JOB'
   order by r.exchange_rate_id desc limit 1
 ) end,$rate$);
end $$;

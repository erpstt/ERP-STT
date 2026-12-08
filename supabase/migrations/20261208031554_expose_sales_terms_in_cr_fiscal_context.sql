-- The source RPC has already authorized the transaction in the active company.
set local lock_timeout = '5s';

do $$
declare
  definition text := pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure);
  marker constant text := $marker$'currency',(select currency_code from public.currencies where currency_id=source.currency_id),$marker$;
begin
  if length(definition) - length(replace(definition,marker,'')) <> length(marker) then
    raise exception 'No se encontró el contexto fiscal esperado.';
  end if;

  execute replace(definition,marker,marker || $terms$
 'saleTerms',case when p_kind='sale' then (
   select jsonb_build_object('name',pt.term_name,'days',coalesce(i.due_date-i.invoice_date,pt.days_due))
   from public.invoice i left join public.payment_terms pt on pt.term_id=i.payment_term_id
   where i.invoice_id=source.id and i.subsidiary_id=sid
 ) end,$terms$);
end $$;

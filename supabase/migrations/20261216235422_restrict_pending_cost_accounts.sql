set local lock_timeout='5s';
do $patch$
declare definition text; needle text:=$old$for line in select value from jsonb_array_elements(payload->'lines') loop$old$;
begin
 definition:=pg_get_functiondef('journal_entry_private.validate_payload(jsonb,bigint)'::regprocedure);
 if position(needle in definition)=0 or position('Costos Pendientes solo admite cuentas' in definition)>0 then raise exception 'Unexpected manual journal validator';end if;
 execute replace(definition,needle,needle||$new$
  if kind=(select name from public.transaction_types where abbreviation='ASI_COS')
   and not exists(select 1 from public.chart_accounts a where a.account_id=(line->>'account_id')::bigint
    and a.account_number ~ '^(513011|513012|513013|224)') then
   raise exception using errcode='22023',message='Costos Pendientes solo admite cuentas que comiencen por 513011, 513012, 513013 o 224.';
  end if;
$new$);
end $patch$;

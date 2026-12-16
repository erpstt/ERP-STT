set local lock_timeout='5s';
do $patch$
declare definition text; needle text:=$old$for line in select value from jsonb_array_elements(payload->'lines') loop$old$;
begin
 definition:=pg_get_functiondef('journal_entry_private.validate_payload(jsonb,bigint)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Unexpected manual journal validator';end if;
 definition:=replace(definition,needle,needle||$new$
  if kind=(select name from public.transaction_types where abbreviation='ASI_PEN')
   and not exists(select 1 from public.chart_accounts a where a.account_id=(line->>'account_id')::bigint
    and a.account_number in('113003','413001')) then
   raise exception using errcode='22023',message='Pendientes de facturar solo admite las cuentas 113003 y 413001.';
  end if;
$new$);
 execute definition;
end $patch$;

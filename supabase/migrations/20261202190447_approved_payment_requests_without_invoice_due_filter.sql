-- Candidate eligibility follows the approved payment request, independently of
-- invoice due dates. Keep the existing SID, currency, supplier and batch guards.
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
declare
 target regprocedure:='payment_batch_private.payment_batch_candidates_legacy_cr(jsonb)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 predicate text:='having min(i.due_date)<=due_to';
 declaration text:='due_to date:=coalesce(nullif(p->>''dueTo'','''')::date,''2999-12-31''::date);';
begin
 if array_length(string_to_array(definition,predicate),1)<>2
 or array_length(string_to_array(definition,declaration),1)<>2 then
  raise exception 'La consulta de solicitudes aprobadas cambió; revise la migración.';
 end if;
 -- CREATE OR REPLACE preserves the protected function's OID and privileges.
 -- Old clients may still submit dueTo; it no longer restricts this query.
 execute replace(replace(definition,predicate,''),declaration,'');
end$$;
notify pgrst,'reload schema';

-- Qualify the invoice identifier in the electronic-document edit guard.
-- Preserve permissions, locking, history restrictions and period checks.
set local lock_timeout='5s';
set local statement_timeout='30s';
do $migration$
declare
  definition text := pg_get_functiondef('sales_invoice_private.editable(bigint)'::regprocedure);
  old_clause text := $old$select 1 from gentia_fe_cr.documents where subsidiary_id=sid and source_kind='sale'and source_id=id$old$;
  new_clause text := $new$select 1 from gentia_fe_cr.documents d where d.subsidiary_id=sid and d.source_kind='sale'and d.source_id=i.invoice_id$new$;
begin
  if position(old_clause in definition)=0 then
    if position(new_clause in definition)>0 then return; end if;
    raise exception 'Unexpected sales invoice electronic-document guard; no change applied';
  end if;
  if (length(definition)-length(replace(definition,old_clause,'')))/length(old_clause)<>1 then
    raise exception 'Expected exactly one sales invoice electronic-document guard';
  end if;
  execute replace(definition,old_clause,new_clause);
end
$migration$;

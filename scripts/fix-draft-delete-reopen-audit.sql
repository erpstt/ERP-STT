DO $fix$
declare d text;needle text;replacement text;
begin
 d:=pg_get_functiondef('reconciliation_private.draft_delete_snapshot(bigint,date,bigint)'::regprocedure);
 needle:=$old$where c.contype='f'and c.confrelid='public.bank_reconciliation'::regclass;$old$;
 replacement:=$new$where c.contype='f'and c.confrelid='public.bank_reconciliation'::regclass
 and not (
  c.conrelid='reconciliation_private.reopen_events'::regclass
  and c.conkey=array[(select attnum from pg_attribute where attrelid='reconciliation_private.reopen_events'::regclass and attname='reconciliation_id')]::smallint[]
  and c.confkey=array[(select attnum from pg_attribute where attrelid='public.bank_reconciliation'::regclass and attname='reconciliation_id')]::smallint[]
  and c.confdeltype='a' and c.convalidated and not c.condeferrable
  and not exists(select 1 from reconciliation_private.reopen_events e where e.reconciliation_id=rec.reconciliation_id)
 );$new$;
 if (length(d)-length(replace(d,needle,'')))/length(needle)<>1 then raise exception 'Draft dependency guard changed';end if;
 execute replace(d,needle,replacement);
end $fix$;

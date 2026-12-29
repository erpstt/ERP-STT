-- Enrich each existing authorized row without joining/multiplying deposit totals.
set local lock_timeout='5s';
do $$declare definition text;patched text;
begin
 definition:=pg_get_functiondef('bank_deposit_private.bank_deposit_report(jsonb)'::regprocedure);
 patched:=replace(definition,'''memo'',d.memo,''journalId'',d.journal_id', $replacement$
 'costCenters',coalesce((select jsonb_agg(jsonb_build_object('id',c.cost_center_id,'code',c.code,'name',c.name) order by c.code,c.name,c.cost_center_id)
   from public.cost_centers c where(c.subsidiary_id=d.subsidiary_id or c.subsidiary_id is null)
   and exists(select 1 from public.bank_deposit_line l where l.deposit_id=d.deposit_id and l.cost_center_id=c.cost_center_id)),'[]'::jsonb),
 'memo',d.memo,'journalId',d.journal_id$replacement$);
 if definition=patched then raise exception 'Unexpected deposit report definition';end if;
 execute patched;
end$$;
notify pgrst,'reload schema';

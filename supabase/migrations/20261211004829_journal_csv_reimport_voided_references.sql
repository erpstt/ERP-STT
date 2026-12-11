-- Import receipts remain immutable. A reference reservation points to its latest
-- correction only after every previous journal has a posted reversal.
set local lock_timeout='5s';
set local statement_timeout='60s';

create function journal_csv_private.reference_journals(p_sid bigint,p_reference text)
returns table(journal_id bigint) language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select distinct case when e->>'journalId' ~ '^[0-9]{1,18}$' then (e->>'journalId')::bigint end
 from (select h.result from public.journal_csv_imports h where h.subsidiary_id=p_sid
 union all select h.result from journal_csv_private.imports h where h.subsidiary_id=p_sid)h
 cross join lateral jsonb_array_elements(coalesce(h.result->'entries','[]'::jsonb))e
 where e->>'reference'=p_reference
$$;

create function journal_csv_private.reference_reusable(p_sid bigint,p_reference text)
returns boolean language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select not exists(
  select 1 from journal_csv_private.reference_journals(p_sid,p_reference)e
  left join public.journal j on j.journal_id=e.journal_id and j.subsidiary_id=p_sid
  where j.journal_id is null or j.status is distinct from 'ANULADO'
   or not exists(select 1 from public.journal reversal where reversal.reversed_from_journal_id=j.journal_id
    and reversal.subsidiary_id=p_sid and reversal.status='CONTABILIZADO')
 )and not exists(
  select 1 from journal_csv_private.documents d where d.subsidiary_id=p_sid and d.reference=p_reference
  and not exists(select 1 from journal_csv_private.imports h cross join lateral jsonb_array_elements(coalesce(h.result->'entries','[]'::jsonb))e where h.id=d.receipt_id and h.subsidiary_id=p_sid and e->>'reference'=p_reference)
 )
$$;

create function journal_csv_private.voided_lineage(p_rows jsonb,p_sid bigint)
returns text language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(':'||string_agg(journal_id::text,','order by journal_id),'')from(
 select distinct j.journal_id from(select distinct r->>'asiento_referencia' reference from jsonb_array_elements(p_rows)r)refs
 cross join lateral journal_csv_private.reference_journals(p_sid,refs.reference)e
 join public.journal j on j.journal_id=e.journal_id and j.subsidiary_id=p_sid and j.status='ANULADO'
 where exists(select 1 from public.journal reversal where reversal.reversed_from_journal_id=j.journal_id
  and reversal.subsidiary_id=p_sid and reversal.status='CONTABILIZADO'))voided
$$;

do $$declare definition text;marker text;signature text;begin
 definition:=pg_get_functiondef('journal_csv_private.build_batch(jsonb,bigint)'::regprocedure);
 marker:=replace($old$if exists(select 1 from journal_csv_private.documents where subsidiary_id=p_sid and reference_hash=banking_csv_private.sha(grp.reference)and reference=grp.reference)
    or exists(select 1 from public.journal_csv_imports h cross join lateral jsonb_array_elements(coalesce(h.result->'entries','[]'::jsonb))e where h.subsidiary_id=p_sid and e->>'reference'=grp.reference)then$old$,E'\r\n',E'\n');
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Journal reference guard changed';end if;
 definition:=replace(definition,marker,'if not journal_csv_private.reference_reusable(p_sid,grp.reference)then');
 definition:=replace(definition,'La referencia del asiento ya fue importada. Consulte su comprobante o use una referencia nueva para una operación nueva.',
 'La referencia tiene un asiento vigente o una anulación incompleta. Solo puede reutilizarse cuando el anterior está anulado con su reversión contabilizada.');
 execute definition;

 foreach signature in array array['public.journal_csv_preview(jsonb,bigint)','public.journal_csv_import(jsonb,bigint,jsonb,text,text)']loop
  definition:=pg_get_functiondef(signature::regprocedure);
  marker:='fp text:=banking_csv_private.sha(rows::text)';
  if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Journal receipt fingerprint changed: %',signature;end if;
  definition:=replace(definition,marker,'fp text:=banking_csv_private.sha(rows::text||journal_csv_private.voided_lineage(rows,p_subsidiary_id))');
  if signature like 'public.journal_csv_import(%'then
   marker:=$old$insert into journal_csv_private.documents(subsidiary_id,reference,receipt_id)select p_subsidiary_id,x->>'asiento_referencia',receipt from jsonb_array_elements(rows)x group by x->>'asiento_referencia';$old$;
   if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Journal reference reservation changed';end if;
   definition:=replace(definition,marker,replace(marker,';',' on conflict(subsidiary_id,reference_hash)do update set receipt_id=excluded.receipt_id;'));
  end if;
  execute definition;
 end loop;

 definition:=pg_get_functiondef('public.import_journal_csv_before_automatic_service_month(jsonb,boolean,bigint)'::regprocedure);
 marker:='file_fingerprint:=md5(p_rows::text);';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Legacy journal receipt fingerprint changed';end if;
 execute replace(definition,marker,'file_fingerprint:=md5(p_rows::text||journal_csv_private.voided_lineage(p_rows,sid));');
end $$;
revoke all on function journal_csv_private.reference_journals(bigint,text),journal_csv_private.reference_reusable(bigint,text),journal_csv_private.voided_lineage(jsonb,bigint)from public,anon,authenticated,service_role;
notify pgrst,'reload schema';

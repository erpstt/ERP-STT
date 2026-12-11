set local lock_timeout='5s';
-- Keep one authoritative copy of the saved source GL, including its books and
-- original units. Row triggers must not independently project the same lines.
do $$declare definition text;marker text;begin
 definition:=pg_get_functiondef('journal_entry_private.reverse_journal_entry(bigint)'::regprocedure);
 marker:='sequence_no bigint;';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Reversal declaration changed';end if;
 definition:=replace(definition,marker,marker||' previous_gl_sync text:=current_setting(''nexo.defer_journal_gl_sync'',true);');
 marker:='select coalesce((select transaction_type_id from transaction_types';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Reversal source validation changed';end if;
 definition:=replace(definition,marker,'perform set_config(''nexo.defer_journal_gl_sync'',''on'',true); '||marker);
 marker:='update journal set status=''ANULADO'' where journal_id=source.journal_id;return new_id;';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Reversal return changed';end if;
 definition:=replace(definition,marker,'update journal set status=''ANULADO'' where journal_id=source.journal_id;perform set_config(''nexo.defer_journal_gl_sync'',coalesce(previous_gl_sync,''''),true);return new_id; exception when others then perform set_config(''nexo.defer_journal_gl_sync'',coalesce(previous_gl_sync,''''),true);raise;');
 execute definition;
end $$;

-- Private, durable evidence of the explicitly authorized historical repair.
create table journal_entry_private.reversal_gl_repairs(
 repair_key text primary key,recorded_at timestamptz not null default clock_timestamp(),
 reason text not null,journal_id bigint not null,source_journal_id bigint not null,
 before_rows jsonb not null,after_rows jsonb,removed_ids bigint[],
 check(jsonb_typeof(before_rows)='array'),check(after_rows is null or jsonb_typeof(after_rows)='array')
);
alter table journal_entry_private.reversal_gl_repairs enable row level security;
revoke all on journal_entry_private.reversal_gl_repairs from public,anon,authenticated,service_role;
notify pgrst,'reload schema';

-- Enrich existing replies on the next read-only Gmail synchronization.
-- Preserve correlation, verified sender checks and the existing RPC privileges.
do $$declare definition text;marker text;begin
 definition:=pg_get_functiondef('public.statement_reply_ingest(text,uuid,jsonb)'::regprocedure);
 marker:='insert into statement_reply_private.replies(';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Reply insert changed';end if;
 definition:=replace(definition,marker,'insert into statement_reply_private.replies as stored(');
 marker:='on conflict(mailbox,message_id) do nothing;';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Reply conflict handling changed';end if;
 definition:=replace(definition,marker,$patch$on conflict(mailbox,message_id) do update set attachments=excluded.attachments
 where stored.communication_id=excluded.communication_id and stored.sender=excluded.sender
 and stored.attachments is distinct from excluded.attachments
 and exists(select 1 from jsonb_array_elements(excluded.attachments) a where a->>'data' ~ '^data:image/(png|jpeg|gif|webp);base64,');$patch$);
 execute definition;
end $$;
-- Prioritize previously imported replies whose images have only metadata.
update statement_reply_private.checks c set checked_at='1970-01-01'::timestamptz
where exists(select 1 from statement_reply_private.replies r cross join lateral jsonb_array_elements(r.attachments) a
 where r.communication_id=c.communication_id and r.mailbox=c.mailbox
 and a->>'mime' in('image/png','image/jpeg','image/gif','image/webp') and not(a ? 'data'));
notify pgrst,'reload schema';

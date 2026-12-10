create schema statement_reply_private;
revoke all on schema statement_reply_private from public,anon,authenticated,service_role;
create table statement_reply_private.mailboxes(
 mailbox text primary key,lease uuid,lease_until timestamptz,last_success timestamptz,last_attempt timestamptz,error text
);
create table statement_reply_private.checks(
 mailbox text not null,communication_id uuid not null references public.comunicaciones_logs(id),checked_at timestamptz not null,
 primary key(mailbox,communication_id)
);
create table statement_reply_private.replies(
 id uuid primary key default gen_random_uuid(),communication_id uuid not null references public.comunicaciones_logs(id),
 mailbox text not null,message_id text not null,sender text not null,sender_name text,subject text,
 sent_at timestamptz,received_at timestamptz not null,body text not null,attachments jsonb not null default '[]',
 imported_at timestamptz not null default now(),unique(mailbox,message_id)
);
create index statement_reply_thread on statement_reply_private.replies(communication_id,received_at,id);
alter table statement_reply_private.mailboxes enable row level security;
alter table statement_reply_private.checks enable row level security;
alter table statement_reply_private.replies enable row level security;
revoke all on all tables in schema statement_reply_private from public,anon,authenticated,service_role;

create function public.statement_reply_claim(p_mailbox text)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m statement_reply_private.mailboxes;targets jsonb;
begin
 if length(p_mailbox)>254 or p_mailbox!~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Buzón inválido.';end if;
 insert into statement_reply_private.mailboxes(mailbox)values(p_mailbox)on conflict do nothing;
 select * into m from statement_reply_private.mailboxes where mailbox=p_mailbox for update;
 if m.lease_until>now() then return null;end if;
 select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) into targets from(
 select l.id,l.message_id from public.comunicaciones_logs l left join statement_reply_private.checks c on c.communication_id=l.id and c.mailbox=p_mailbox
 where l.tipo_notificacion='ESTADO_CUENTA' and l.message_id is not null and l.estado in('ENVIADO','INCIERTO')
 and (c.checked_at is null or c.checked_at<now()-interval '3 minutes')
 order by c.checked_at nulls first,l.created_at desc,l.id limit 20)t;
 if jsonb_array_length(targets)=0 then return null;end if;
 update statement_reply_private.mailboxes set lease=gen_random_uuid(),lease_until=now()+interval '3 minutes',last_attempt=now() where mailbox=p_mailbox returning * into m;
 return jsonb_build_object('lease',m.lease,'targets',targets);
end $$;

create function public.statement_reply_ingest(p_mailbox text,p_lease uuid,p_message jsonb) returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare communication uuid;refs text[];sender text:=lower(trim(p_message->>'sender'));mid text:=p_message->>'message_id';inserted integer;
begin
 if not exists(select 1 from statement_reply_private.mailboxes where mailbox=p_mailbox and lease=p_lease and lease_until>now()) then raise exception 'Recepción no autorizada.';end if;
 if mid is null or length(mid)>1000 or mid!~ '^<[^<>[:space:]]+>$' or sender is null or sender!~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$' then return false;end if;
 if jsonb_typeof(p_message->'references') is distinct from 'array' or jsonb_array_length(p_message->'references')>100 or length(coalesce(p_message->>'body',''))>100000 then return false;end if;
 select array_agg(value) into refs from jsonb_array_elements_text(p_message->'references');
 select l.id into communication from public.comunicaciones_logs l
 where l.tipo_notificacion='ESTADO_CUENTA' and l.message_id=any(refs) and l.estado in('ENVIADO','INCIERTO')
 and exists(select 1 from regexp_split_to_table(l.destinatario,'[,;]')e where lower(trim(e))=sender)
 order by array_position(refs,l.message_id),l.created_at desc limit 1;
 if communication is null then return false;end if;
 insert into statement_reply_private.replies(communication_id,mailbox,message_id,sender,sender_name,subject,sent_at,received_at,body,attachments)
 values(communication,p_mailbox,mid,sender,left(p_message->>'sender_name',300),left(p_message->>'subject',500),nullif(p_message->>'sent_at','')::timestamptz,
 (p_message->>'received_at')::timestamptz,coalesce(p_message->>'body',''),case when jsonb_typeof(p_message->'attachments')='array' and jsonb_array_length(p_message->'attachments')<=30 then p_message->'attachments' else '[]'::jsonb end)
 on conflict(mailbox,message_id) do nothing;
 get diagnostics inserted=row_count;return inserted=1;
end $$;

create function public.statement_reply_finish(p_mailbox text,p_lease uuid,p_checked uuid[],p_error text default null)returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if not exists(select 1 from statement_reply_private.mailboxes where mailbox=p_mailbox and lease=p_lease and lease_until>now() for update) then return false;end if;
 insert into statement_reply_private.checks(mailbox,communication_id,checked_at)select p_mailbox,id,now() from public.comunicaciones_logs where id=any(p_checked) and tipo_notificacion='ESTADO_CUENTA'
 on conflict(mailbox,communication_id)do update set checked_at=excluded.checked_at;
 update statement_reply_private.mailboxes set lease=null,lease_until=null,error=left(p_error,500),last_success=case when p_error is null then now()else last_success end where mailbox=p_mailbox;return true;
end $$;

create function public.statement_reply_history(p_customer bigint,p_sid bigint default null)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=statement_access_private.enter('get',p_sid);
begin
 return jsonb_build_object('counts',coalesce((select jsonb_agg(to_jsonb(t))from(select r.communication_id,count(*) total,max(r.received_at) latest from statement_reply_private.replies r join public.comunicaciones_logs l on l.id=r.communication_id where l.customer_id=p_customer and l.id_subsidiaria=sid and l.tipo_notificacion='ESTADO_CUENTA' group by r.communication_id)t),'[]'::jsonb),
 'sync',(select jsonb_build_object('last_success',last_success,'last_attempt',last_attempt,'error',error)from statement_reply_private.mailboxes order by last_attempt desc nulls last limit 1));
end $$;
create function public.statement_communication_thread(p_customer bigint,p_communication uuid,p_sid bigint default null)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=statement_access_private.enter('get',p_sid);l public.comunicaciones_logs;
begin
 select * into l from public.comunicaciones_logs where id=p_communication and customer_id=p_customer and id_subsidiaria=sid and tipo_notificacion='ESTADO_CUENTA';
 if not found then raise exception using errcode='42501',message='La comunicación no está disponible.';end if;
 return jsonb_build_object('original',jsonb_build_object('id',l.id,'recipient',l.destinatario,'created_at',l.created_at,'sent_at',l.enviado_at,'status',l.estado,'cutoff',l.fecha_corte,'subject_template',l.asunto_template,'body_template',l.cuerpo_template,'payload',l.payload),
 'replies',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'sender',r.sender,'sender_name',r.sender_name,'subject',r.subject,'received_at',r.received_at,'sent_at',r.sent_at,'body',r.body,'attachments',r.attachments)order by r.received_at,r.id)from statement_reply_private.replies r where r.communication_id=l.id),'[]'::jsonb));
end $$;
create function public.statement_archive_sent_content(p_id uuid,p_subject text,p_body text)returns void language sql security definer set search_path=pg_catalog,public,pg_temp as $$
 update public.comunicaciones_logs set payload=payload||jsonb_build_object('sent_subject',left(p_subject,500),'sent_body',left(p_body,100000))where id=p_id and tipo_notificacion='ESTADO_CUENTA';
$$;
revoke all on function public.statement_reply_claim(text),public.statement_reply_ingest(text,uuid,jsonb),public.statement_reply_finish(text,uuid,uuid[],text),public.statement_archive_sent_content(uuid,text,text)from public,anon,authenticated;
grant execute on function public.statement_reply_claim(text),public.statement_reply_ingest(text,uuid,jsonb),public.statement_reply_finish(text,uuid,uuid[],text),public.statement_archive_sent_content(uuid,text,text)to service_role;
revoke all on function public.statement_reply_history(bigint,bigint),public.statement_communication_thread(bigint,uuid,bigint)from public,anon,service_role;
grant execute on function public.statement_reply_history(bigint,bigint),public.statement_communication_thread(bigint,uuid,bigint)to authenticated;
notify pgrst,'reload schema';

-- Snapshot the assigned person's identity from trusted user data for all new notifications.
create or replace function support_private.enqueue(p_id bigint,p_event text,p_heading text,p_body text,p_owner boolean) returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c support_private.cases;payload jsonb;owner_name text;event_type text;
begin
 select * into strict c from support_private.cases where id=p_id;
 select nullif(btrim(concat_ws(' ',first_name,last_name)),'') into owner_name from public.users where user_id=c.assignee_id;
 event_type:=case when p_event like 'create:%' then 'CREATE' when p_event like 'assign:%' then 'ASSIGN' else 'REPLY' end;
 payload:=jsonb_build_object('id',c.id,'number',c.number,'subject',c.subject,'company',c.subsidiary_name,'requester',c.requester_name,'priority',c.priority,'status',c.status,'heading',p_heading,'body',left(p_body,4000),
  'assignee',c.assignee_email,'assignee_email',c.assignee_email,'assignee_name',owner_name,'event_type',event_type,
  'first_response_due_at',case when c.first_response_at is null then c.first_response_due_at end,'resolution_due_at',c.resolution_due_at,'timezone',c.sla_calendar->>'timezone');
 insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload) values(c.id,p_event,'SOLICITANTE',c.requester_email,payload||jsonb_build_object('audience','SOLICITANTE'));
 if p_owner then
  insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload)
  values(c.id,p_event,'RESPONSABLE',c.assignee_email,payload||jsonb_build_object('audience','RESPONSABLE','heading',case when event_type='CREATE' then 'Tiene un nuevo caso en espera de soporte' when event_type='ASSIGN' then 'Tiene un caso de soporte asignado' else 'Un caso de soporte tiene una nueva respuesta' end));
 end if;
end $$;
revoke all on function support_private.enqueue(bigint,text,text,text,boolean) from public,anon,authenticated,service_role;

create or replace function public.support_email_claim() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j support_private.email_jobs;owner_email text;owner_name text;enriched jsonb;
begin
 update support_private.email_jobs set status='INCIERTO',error='El envío no pudo confirmarse. Revise el servidor de correo antes de reenviar.' where status='ENVIANDO' and lease_until<now();
 update support_private.email_jobs e set status='OMITIDO',error='El estado, responsable o plazo del caso cambió antes del envío.' from support_private.cases c
 where e.case_id=c.id and e.is_reminder and e.status in('PENDIENTE','ERROR') and(
  c.status in('RESUELTO','ESPERANDO_USUARIO') or c.sla_cycle<>e.reminder_cycle or not c.sla_reminders_enabled
  or(e.reminder_milestone='RESPONSE' and c.first_response_at is not null)
  or(e.reminder_milestone='RESPONSE' and(e.payload->>'due_at')::timestamptz<>c.first_response_due_at)
  or(e.reminder_milestone='RESOLUTION' and(e.payload->>'due_at')::timestamptz<>c.resolution_due_at)
  or(e.reminder_stage='WARNING' and(e.payload->>'due_at')::timestamptz<=now())
  or(e.reminder_stage='OVERDUE' and(e.payload->>'due_at')::timestamptz>now()));
 select * into j from support_private.email_jobs e where(e.status='PENDIENTE' or(e.status='ERROR' and e.attempts<3)) and e.available_at<=now()
 and(not e.is_reminder or exists(select 1 from support_private.cases c where c.id=e.case_id and support_private.working_day((now() at time zone(c.sla_calendar->>'timezone'))::date,c.sla_calendar)
  and extract(hour from(now() at time zone(c.sla_calendar->>'timezone')))*60+extract(minute from(now() at time zone(c.sla_calendar->>'timezone'))) between(c.sla_calendar->>'start_minute')::integer and(c.sla_calendar->>'end_minute')::integer-1))
 order by e.available_at,e.id for update skip locked limit 1;
 if not found then return null;end if;
 update support_private.email_jobs set status='ENVIANDO',attempts=attempts+1,lease=gen_random_uuid(),lease_until=now()+interval '3 minutes' where id=j.id returning * into j;
 -- Enrich older queued messages and reminders at claim time without rewriting their history.
 owner_email:=coalesce(nullif(j.payload->>'assignee_email',''),nullif(j.payload->>'assignee',''),(select c.assignee_email from support_private.cases c where c.id=j.case_id));
 owner_name:=coalesce(nullif(j.payload->>'assignee_name',''),(select nullif(btrim(concat_ws(' ',u.first_name,u.last_name)),'') from public.users u where lower(u.email)=lower(owner_email)));
 enriched:=j.payload||jsonb_build_object('assignee_name',owner_name,'assignee_email',owner_email,'assignee',owner_email,'audience',j.recipient_kind);
 return jsonb_build_object('id',j.id,'lease',j.lease,'recipient',j.recipient,'payload',enriched);
end $$;
revoke all on function public.support_email_claim() from public,anon,authenticated;
grant execute on function public.support_email_claim() to service_role;
notify pgrst,'reload schema';

-- CSAT is created only by future, recorded status transitions. No retroactive mail.
create table support_private.csat_surveys(
 id uuid primary key default gen_random_uuid(),case_id bigint not null references support_private.cases(id),
 resolution_message_id bigint not null unique references support_private.messages(id),
 status text not null default 'PENDIENTE' check(status in('PENDIENTE','ENVIADA','RESPONDIDA','VENCIDA','ANULADA','ERROR','INCIERTO')),
 token_hash text unique check(token_hash ~ '^[a-f0-9]{64}$'),snapshot jsonb not null,calendar jsonb not null,
 resolved_at timestamptz not null,created_at timestamptz not null default clock_timestamp(),
 sent_at timestamptz,expires_at timestamptz,reminder_due_at timestamptz,reminder_sent_at timestamptz,
 invalidated_at timestamptz,answered_at timestamptz,score smallint check(score between 1 and 5),
 comment text check(length(comment)<=500),check((score is null)=(answered_at is null))
);
create index csat_case_history on support_private.csat_surveys(case_id,resolved_at desc);
create index csat_pending_reminders on support_private.csat_surveys(reminder_due_at)where status='ENVIADA'and invalidated_at is null;
create table support_private.csat_deliveries(
 id uuid primary key default gen_random_uuid(),survey_id uuid not null references support_private.csat_surveys(id),
 kind text not null check(kind in('INVITACION','RECORDATORIO')),
 status text not null default 'PENDIENTE' check(status in('PENDIENTE','ENVIANDO','ENVIADO','ERROR','INCIERTO','OMITIDO')),
 attempts integer not null default 0,available_at timestamptz not null default clock_timestamp(),
 lease uuid,lease_until timestamptz,sent_at timestamptz,message_id text,error text,
 unique(survey_id,kind)
);
create index csat_delivery_queue on support_private.csat_deliveries(available_at)where status in('PENDIENTE','ERROR','ENVIANDO');
alter table support_private.csat_surveys enable row level security;
alter table support_private.csat_deliveries enable row level security;
revoke all on support_private.csat_surveys,support_private.csat_deliveries from public,anon,authenticated,service_role;

create function support_private.csat_now()returns timestamptz language sql volatile set search_path=pg_catalog as $$select clock_timestamp()$$;
create function support_private.csat_reminder_date(p_sent timestamptz,p_calendar jsonb)returns timestamptz
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare tz text:=p_calendar->>'timezone';local_sent timestamp:=p_sent at time zone tz;d date:=local_sent::date;days integer:=0;mins integer;
begin
 for attempt in 1..366 loop
  d:=d+1;if support_private.working_day(d,p_calendar)then days:=days+1;end if;
  if days=3 then
   mins:=extract(hour from local_sent)::integer*60+extract(minute from local_sent)::integer;
   if mins<(p_calendar->>'start_minute')::integer or mins>=(p_calendar->>'end_minute')::integer then mins:=(p_calendar->>'start_minute')::integer;end if;
   return(d::timestamp+make_interval(mins=>mins))at time zone tz;
  end if;
 end loop;return null;
end $$;

create function support_private.csat_status_event()returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c support_private.cases;cal jsonb;survey uuid;owner_name text;t timestamptz:=support_private.csat_now();
begin
 if new.old_status is not distinct from new.new_status then return new;end if;
 select * into strict c from support_private.cases where id=new.case_id for update;
 if new.old_status='RESUELTO'and new.new_status<>'RESUELTO'then
  update support_private.csat_surveys set invalidated_at=t,status=case when status='RESPONDIDA'then status else 'ANULADA'end where case_id=c.id and invalidated_at is null;
  update support_private.csat_deliveries d set status='OMITIDO',lease=null,lease_until=null where survey_id in(select id from support_private.csat_surveys where case_id=c.id and invalidated_at is not null)and status in('PENDIENTE','ERROR','ENVIANDO');
 elsif new.new_status='RESUELTO'then
  select calendar into strict cal from support_private.settings;
  select coalesce(nullif(trim(concat_ws(' ',first_name,last_name)),''),c.assignee_email)into owner_name from public.users where user_id=c.assignee_id;
  insert into support_private.csat_surveys(case_id,resolution_message_id,resolved_at,calendar,snapshot)
  values(c.id,new.id,new.created_at,cal,jsonb_build_object('number',c.number,'title',c.subject,'requester_name',c.requester_name,'recipient',c.requester_email,'assignee',coalesce(owner_name,c.assignee_email),'resolved_at',new.created_at,'timezone',cal->>'timezone'))
  on conflict(resolution_message_id)do nothing returning id into survey;
  if survey is not null then insert into support_private.csat_deliveries(survey_id,kind)values(survey,'INVITACION');end if;
 end if;return new;
end $$;
create trigger support_csat_status_event after insert on support_private.messages for each row execute function support_private.csat_status_event();

create function public.support_csat_schedule()returns integer language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare t timestamptz:=support_private.csat_now();n integer;
begin
 update support_private.csat_surveys set status='VENCIDA'where status='ENVIADA'and expires_at<=t;
 insert into support_private.csat_deliveries(survey_id,kind)
 select s.id,'RECORDATORIO'from support_private.csat_surveys s join support_private.cases c on c.id=s.case_id
 where s.status='ENVIADA'and s.invalidated_at is null and s.answered_at is null and s.reminder_due_at<=t and s.expires_at>t and c.status='RESUELTO'
 on conflict(survey_id,kind)do nothing;get diagnostics n=row_count;return n;
end $$;
create function public.support_csat_claim()returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare claimed support_private.csat_deliveries;survey support_private.csat_surveys;candidate record;case_status text;t timestamptz:=support_private.csat_now();
begin
 -- Every mutating delivery path locks case -> survey -> delivery, including
 -- stale leases. SKIP LOCKED keeps different workers and reopenings independent.
 for candidate in select d.id,d.survey_id,s.case_id from support_private.csat_deliveries d join support_private.csat_surveys s on s.id=d.survey_id
 where(d.status in('PENDIENTE','ERROR')and d.attempts<3 and d.available_at<=t)or(d.status='ENVIANDO'and d.lease_until<=t)
 order by s.case_id,d.available_at,d.id limit 100 loop
  select status into case_status from support_private.cases where id=candidate.case_id for update skip locked;if not found then continue;end if;
  select * into survey from support_private.csat_surveys where id=candidate.survey_id for update skip locked;if not found then continue;end if;
  select * into claimed from support_private.csat_deliveries where id=candidate.id for update skip locked;if not found then continue;end if;
  if claimed.status='ENVIANDO'and claimed.lease_until<=t then
   update support_private.csat_deliveries set status='INCIERTO',error='Envío sin confirmar. No se reenvía automáticamente.'where id=claimed.id;
   if claimed.kind='INVITACION'and survey.status in('PENDIENTE','ERROR')and survey.invalidated_at is null then update support_private.csat_surveys set status='INCIERTO'where id=survey.id;end if;continue;
  end if;
  if claimed.status not in('PENDIENTE','ERROR')or claimed.attempts>=3 or claimed.available_at>t then continue;end if;
  if survey.invalidated_at is not null or case_status<>'RESUELTO'or not(
   claimed.kind='INVITACION'and survey.status in('PENDIENTE','ERROR')or claimed.kind='RECORDATORIO'and survey.status='ENVIADA'and survey.expires_at>t)then
   update support_private.csat_deliveries set status='OMITIDO'where id=claimed.id;continue;
  end if;
  update support_private.csat_deliveries set status='ENVIANDO',attempts=attempts+1,lease=gen_random_uuid(),lease_until=t+interval '2 minutes'where id=claimed.id returning * into claimed;
  return jsonb_build_object('id',claimed.id,'survey_id',claimed.survey_id,'lease',claimed.lease,'kind',claimed.kind);
 end loop;return null;
end $$;
create function public.support_csat_prepare(p_id uuid,p_lease uuid,p_token_hash text)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare s support_private.csat_surveys;d support_private.csat_deliveries;sid uuid;cid bigint;t timestamptz:=support_private.csat_now();
begin
 if p_token_hash!~'^[a-f0-9]{64}$'or p_token_hash is null then raise exception 'Token inválido.';end if;
 select survey_id into sid from support_private.csat_deliveries where id=p_id;select case_id into cid from support_private.csat_surveys where id=sid;
 perform 1 from support_private.cases where id=cid and status='RESUELTO'for update;if not found then return null;end if;
 select * into s from support_private.csat_surveys where id=sid for update;
 select * into d from support_private.csat_deliveries where id=p_id and lease=p_lease and status='ENVIANDO'and lease_until>t for update;
 if not found or s.invalidated_at is not null or s.status in('RESPONDIDA','VENCIDA','ANULADA','INCIERTO')then return null;end if;
 if d.kind='RECORDATORIO'and(s.status<>'ENVIADA'or s.expires_at<=t or s.token_hash is distinct from p_token_hash)then return null;end if;
 if d.kind='INVITACION'then update support_private.csat_surveys set token_hash=p_token_hash where id=s.id;end if;
 return s.snapshot||jsonb_build_object('kind',d.kind,'expires_at',coalesce(s.expires_at,((t at time zone(s.calendar->>'timezone'))+interval '7 days')at time zone(s.calendar->>'timezone')));
end $$;
create function public.support_csat_finish(p_id uuid,p_lease uuid,p_status text,p_message text,p_error text)returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare s support_private.csat_surveys;d support_private.csat_deliveries;sid uuid;cid bigint;t timestamptz:=support_private.csat_now();
begin
 if p_status not in('ENVIADO','ERROR','INCIERTO','OMITIDO')then raise exception 'Estado inválido.';end if;
 select survey_id into sid from support_private.csat_deliveries where id=p_id;select case_id into cid from support_private.csat_surveys where id=sid;
 perform 1 from support_private.cases where id=cid for update;select * into s from support_private.csat_surveys where id=sid for update;
 select * into d from support_private.csat_deliveries where id=p_id and lease=p_lease and status='ENVIANDO'for update;if not found then return false;end if;
 update support_private.csat_deliveries set status=p_status,sent_at=case when p_status='ENVIADO'then t end,message_id=left(p_message,1000),error=left(p_error,500),available_at=t+interval '5 minutes',lease=null,lease_until=null where id=d.id;
 if s.invalidated_at is not null then return true;end if;
 if d.kind='INVITACION'and p_status='ENVIADO'then
  update support_private.csat_surveys set status='ENVIADA',sent_at=t,expires_at=((t at time zone(calendar->>'timezone'))+interval '7 days')at time zone(calendar->>'timezone'),reminder_due_at=support_private.csat_reminder_date(t,calendar)where id=s.id;
 elsif d.kind='INVITACION'and p_status in('ERROR','INCIERTO')then update support_private.csat_surveys set status=p_status where id=s.id;
 elsif d.kind='RECORDATORIO'and p_status='ENVIADO'then update support_private.csat_surveys set reminder_sent_at=t where id=s.id;end if;return true;
end $$;

-- Called only by the server. Public visitors never receive database credentials.
create function public.support_csat_public(p_hash text,p_submit boolean default false,p_score integer default null,p_comment text default '')returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare s support_private.csat_surveys;cid bigint;t timestamptz:=support_private.csat_now();
begin
 if p_hash is null or p_hash!~'^[a-f0-9]{64}$'then return jsonb_build_object('status','NO_DISPONIBLE');end if;
 select case_id into cid from support_private.csat_surveys where token_hash=p_hash;if not found then return jsonb_build_object('status','NO_DISPONIBLE');end if;
 perform 1 from support_private.cases where id=cid for update;select * into s from support_private.csat_surveys where token_hash=p_hash for update;
 if s.status='RESPONDIDA'then return jsonb_build_object('status','RESPONDIDA');end if;
 if s.invalidated_at is not null or s.status='ANULADA'or not exists(select 1 from support_private.cases where id=cid and status='RESUELTO')then return jsonb_build_object('status','ANULADA');end if;
 if s.expires_at<=t or s.status='VENCIDA'then update support_private.csat_surveys set status='VENCIDA'where id=s.id;return jsonb_build_object('status','VENCIDA');end if;
 if s.status<>'ENVIADA'then return jsonb_build_object('status','NO_DISPONIBLE');end if;
 if p_submit then
  if p_score is null or p_score not between 1 and 5 or length(coalesce(p_comment,''))>500 then raise exception 'Seleccione una nota de 1 a 5 y un comentario de hasta 500 caracteres.';end if;
  update support_private.csat_surveys set status='RESPONDIDA',score=p_score,comment=nullif(trim(p_comment),''),answered_at=t where id=s.id;
  return jsonb_build_object('status','RESPONDIDA');
 end if;
 return jsonb_build_object('status','ENVIADA','number',s.snapshot->>'number','title',s.snapshot->>'title','assignee',s.snapshot->>'assignee','resolved_at',s.resolved_at,'expires_at',s.expires_at,'timezone',s.calendar->>'timezone');
end $$;

create function support_private.csat_metrics(p_cases bigint[],p_asof timestamptz)returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with latest as(select distinct on(case_id)case_id,score from support_private.csat_surveys where case_id=any(p_cases)and answered_at<=p_asof order by case_id,answered_at desc,resolved_at desc,id desc),
 sent as(select count(distinct case_id)n from support_private.csat_surveys where case_id=any(p_cases)and sent_at<=p_asof)
 select jsonb_build_object('invited',sent.n,'responses',count(latest.case_id),'satisfied',count(*)filter(where score>=4),'csat',round(100.0*count(*)filter(where score>=4)/nullif(count(latest.case_id),0),1),'average',round(avg(score),2),'response_rate',round(100.0*count(latest.case_id)/nullif(sent.n,0),1),'distribution',(select jsonb_agg(jsonb_build_object('score',n,'count',(select count(*)from latest where score=n))order by n)from generate_series(1,5)n))from sent left join latest on true group by sent.n
$$;
create function public.support_csat_staff(p_case bigint)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform support_private.guard();
 if not exists(select 1 from support_private.cases where id=p_case)then raise exception using errcode='P0002',message='Caso no disponible.';end if;
 return jsonb_build_object('surveys',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'status',case when s.status='ENVIADA'and s.expires_at<=support_private.csat_now()then 'VENCIDA'else s.status end,'resolved_at',s.resolved_at,'sent_at',s.sent_at,'expires_at',s.expires_at,'reminder_due_at',s.reminder_due_at,'reminder_sent_at',s.reminder_sent_at,'invalidated_at',s.invalidated_at,'answered_at',s.answered_at,'score',s.score,'comment',s.comment,'deliveries',(select jsonb_agg(jsonb_build_object('kind',d.kind,'status',d.status,'error',d.error,'attempts',d.attempts))from support_private.csat_deliveries d where d.survey_id=s.id))order by s.resolved_at desc,s.id)from support_private.csat_surveys s where s.case_id=p_case),'[]'::jsonb));
end $$;

-- Add measurements to existing guarded entry points while preserving OIDs/ACLs.
do $$declare definition text;marker text:='return result;';begin
 definition:=pg_get_functiondef('support_private.dashboard(jsonb)'::regprocedure);
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Support dashboard return changed';end if;
 execute replace(definition,marker,$patch$return result||jsonb_build_object('csat',support_private.csat_metrics((select array_agg(cs.id)from support_private.cases cs
 where(date_from is null or cs.created_at>=(date_from::timestamp at time zone tz))and cs.created_at<((date_to+1)::timestamp at time zone tz)
 and(nullif(p->>'subsidiary_id','')is null or cs.subsidiary_id=(p->>'subsidiary_id')::bigint)
 and(nullif(p->>'area_id','')is null or cs.area_id=(p->>'area_id')::bigint)
 and(nullif(p->>'category_id','')is null or cs.category_id=(p->>'category_id')::bigint)
 and(nullif(p->>'assignee_id','')is null or cs.assignee_id=(p->>'assignee_id')::bigint)
 and(nullif(p->>'priority','')is null or cs.priority=p->>'priority')),support_private.csat_now()));$patch$);
 definition:=pg_get_functiondef('support_private.quality_data(date,timestamptz)'::regprocedure);
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Support quality return changed';end if;
 execute replace(definition,marker,$patch$return result||jsonb_build_object('csat',support_private.csat_metrics((select array_agg(id)from support_private.cases where created_at>=v_start and created_at<least(v_end,p_cutoff)),p_cutoff));$patch$);
end $$;
revoke all on function support_private.csat_now(),support_private.csat_reminder_date(timestamptz,jsonb),support_private.csat_status_event(),support_private.csat_metrics(bigint[],timestamptz)from public,anon,authenticated,service_role;
revoke all on function public.support_csat_schedule(),public.support_csat_claim(),public.support_csat_prepare(uuid,uuid,text),public.support_csat_finish(uuid,uuid,text,text,text),public.support_csat_public(text,boolean,integer,text)from public,anon,authenticated;
grant execute on function public.support_csat_schedule(),public.support_csat_claim(),public.support_csat_prepare(uuid,uuid,text),public.support_csat_finish(uuid,uuid,text,text,text),public.support_csat_public(text,boolean,integer,text)to service_role;
revoke all on function public.support_csat_staff(bigint)from public,anon,service_role;
grant execute on function public.support_csat_staff(bigint)to authenticated;
notify pgrst,'reload schema';

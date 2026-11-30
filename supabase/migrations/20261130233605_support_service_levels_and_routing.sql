-- Business-hour targets, category routing and deduplicated reminder notifications.
alter table support_private.catalog add column assignee_id bigint references public.users(user_id);
alter table support_private.catalog add constraint support_category_assignee check(kind='category' or assignee_id is null);
alter table support_private.settings add column calendar jsonb not null default '{"timezone":"America/Costa_Rica","workdays":[1,2,3,4,5],"start_minute":480,"end_minute":1020,"holidays":[]}'::jsonb;
alter table support_private.settings add column revision integer not null default 1;
create table support_private.service_levels(
 priority text primary key check(priority in('ALTA','MEDIA','BAJA')),
 response_minutes integer not null check(response_minutes between 15 and 525600),
 resolution_minutes integer not null check(resolution_minutes between response_minutes and 525600),
 reminder_before_minutes integer not null check(reminder_before_minutes>=0 and reminder_before_minutes<response_minutes),
 reminder_repeat_minutes integer not null check(reminder_repeat_minutes between 60 and 525600),
 reminders_enabled boolean not null default true,escalate_overdue boolean not null default true
);
insert into support_private.service_levels values('ALTA',240,1440,60,480,true,true),('MEDIA',480,2880,60,480,true,true),('BAJA',1440,7200,60,480,true,true);
alter table support_private.service_levels enable row level security;
create table support_private.case_events(
 id bigint generated always as identity primary key,case_id bigint not null references support_private.cases(id),
 actor_id bigint not null references public.users(user_id),actor_name text not null,
 kind text not null check(kind='REASSIGN'),details jsonb not null,created_at timestamptz not null default now()
);
create index support_case_events_case on support_private.case_events(case_id,id);
alter table support_private.case_events enable row level security;
alter table support_private.cases
 add column sla_calendar jsonb,add column sla_response_minutes integer,add column sla_resolution_minutes integer,
 add column sla_before_minutes integer,add column sla_repeat_minutes integer,
 add column sla_reminders_enabled boolean,add column sla_escalate boolean,
 add column first_response_due_at timestamptz,add column first_response_at timestamptz,
 add column resolution_due_at timestamptz,add column paused_at timestamptz,
 add column sla_cycle integer not null default 1;
alter table support_private.email_jobs add column is_reminder boolean not null default false;
alter table support_private.email_jobs add column reminder_cycle integer;
alter table support_private.email_jobs add column reminder_milestone text;
alter table support_private.email_jobs add column reminder_stage text;
alter table support_private.email_jobs drop constraint email_jobs_status_check;
alter table support_private.email_jobs add constraint email_jobs_status_check check(status in('PENDIENTE','ENVIANDO','ENVIADO','ERROR','INCIERTO','OMITIDO'));

create function support_private.eligible_assignee(p_id bigint) returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from public.users u where u.user_id=p_id and u.is_active and u.email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$'
 and exists(select 1 from public.user_roles ur join public.roles r using(role_id) where ur.user_id=u.user_id and lower(r.role_name) in('administrador','administrator','admin'))
 and exists(select 1 from public.user_subsidiaries us join public.subsidiaries s using(subsidiary_id) where us.user_id=u.user_id and s.is_active))
$$;
create function support_private.working_day(p_day date,p_calendar jsonb) returns boolean language sql immutable set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from jsonb_array_elements_text(p_calendar->'workdays') d where d::integer=extract(isodow from p_day)::integer)
 and not exists(select 1 from jsonb_array_elements_text(p_calendar->'holidays') h where h::date=p_day)
$$;
create function support_private.work_add(p_at timestamptz,p_minutes numeric,p_calendar jsonb) returns timestamptz language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare tz text:=p_calendar->>'timezone';d date:=(p_at at time zone tz)::date;cursor_at timestamptz:=p_at;
 start_at timestamptz;end_at timestamptz;remaining numeric:=abs(p_minutes);available numeric;direction integer:=case when p_minutes<0 then -1 else 1 end;
begin
 if p_at is null or p_minutes is null then return null;end if;
 if p_minutes=0 then return p_at;end if;
 for attempt in 1..10000 loop
  start_at:=(d::timestamp+make_interval(mins=>(p_calendar->>'start_minute')::integer)) at time zone tz;
  end_at:=(d::timestamp+make_interval(mins=>(p_calendar->>'end_minute')::integer)) at time zone tz;
  if support_private.working_day(d,p_calendar) then
   if direction=1 then
    cursor_at:=greatest(cursor_at,start_at);
    if cursor_at<end_at then
     available:=extract(epoch from(end_at-cursor_at))/60;
     if remaining<=available then return cursor_at+make_interval(secs=>(remaining*60)::double precision);end if;
     remaining:=remaining-available;
    end if;
   else
    cursor_at:=least(cursor_at,end_at);
    if cursor_at>start_at then
     available:=extract(epoch from(cursor_at-start_at))/60;
     if remaining<=available then return cursor_at-make_interval(secs=>(remaining*60)::double precision);end if;
     remaining:=remaining-available;
    end if;
   end if;
  end if;
  d:=d+direction;
  cursor_at:=case when direction=1 then (d::timestamp at time zone tz) else ((d+1)::timestamp at time zone tz) end;
 end loop;
 raise exception 'No fue posible calcular el plazo laboral.';
end $$;
create function support_private.work_minutes(p_from timestamptz,p_to timestamptz,p_calendar jsonb) returns numeric language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare tz text:=p_calendar->>'timezone';d date:=(p_from at time zone tz)::date;last_day date:=(p_to at time zone tz)::date;
 start_at timestamptz;end_at timestamptz;total numeric:=0;
begin
 if p_from is null or p_to is null or p_to<=p_from then return 0;end if;
 if last_day-d>10000 then raise exception 'El período de atención supera el límite.';end if;
 while d<=last_day loop
  if support_private.working_day(d,p_calendar) then
   start_at:=greatest(p_from,(d::timestamp+make_interval(mins=>(p_calendar->>'start_minute')::integer)) at time zone tz);
   end_at:=least(p_to,(d::timestamp+make_interval(mins=>(p_calendar->>'end_minute')::integer)) at time zone tz);
   total:=total+greatest(0,extract(epoch from(end_at-start_at))/60);
  end if;d:=d+1;
 end loop;return total;
end $$;
create function support_private.case_clock() returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare level support_private.service_levels;owner_id bigint;calendar jsonb;at_time timestamptz;
begin
 if tg_op='INSERT' or new.sla_calendar is null then
  select * into strict level from support_private.service_levels where priority=new.priority;
  select st.calendar into strict calendar from support_private.settings st;
  new.sla_calendar:=calendar;new.sla_response_minutes:=level.response_minutes;new.sla_resolution_minutes:=level.resolution_minutes;
  new.sla_before_minutes:=level.reminder_before_minutes;new.sla_repeat_minutes:=level.reminder_repeat_minutes;
  new.sla_reminders_enabled:=level.reminders_enabled;new.sla_escalate:=level.escalate_overdue;
  new.first_response_due_at:=support_private.work_add(new.created_at,level.response_minutes,calendar);
  new.resolution_due_at:=support_private.work_add(new.created_at,level.resolution_minutes,calendar);
  if new.status='ESPERANDO_USUARIO' then new.paused_at:=new.updated_at;end if;
  if tg_op='INSERT' then
   select cat.assignee_id into owner_id from support_private.catalog cat where cat.id=new.category_id;
   if not support_private.eligible_assignee(owner_id) then select u.user_id into owner_id from public.users u join support_private.settings st on lower(st.owner_email)=lower(u.email) where support_private.eligible_assignee(u.user_id);end if;
   if owner_id is null then raise exception 'Configure un responsable de soporte activo con rol Administrador.';end if;
   new.assignee_id:=owner_id;select email into new.assignee_email from public.users where user_id=owner_id;
  end if;
 elsif new.status is distinct from old.status then
  at_time:=now();
  if old.status='RESUELTO' and new.status<>'RESUELTO' then
   new.sla_cycle:=old.sla_cycle+1;new.resolution_due_at:=support_private.work_add(at_time,new.sla_resolution_minutes,new.sla_calendar);new.paused_at:=null;
  elsif old.status='ESPERANDO_USUARIO' and old.paused_at is not null then
   new.resolution_due_at:=support_private.work_add(old.resolution_due_at,support_private.work_minutes(old.paused_at,at_time,old.sla_calendar),old.sla_calendar);new.paused_at:=null;new.sla_cycle:=old.sla_cycle+1;
  end if;
  if new.status='ESPERANDO_USUARIO' then new.paused_at:=at_time;end if;
 end if;
 return new;
end $$;
create trigger support_case_clock before insert or update on support_private.cases for each row execute function support_private.case_clock();
update support_private.cases set sla_calendar=null;
update support_private.cases cs set first_response_at=(select min(m.created_at) from support_private.messages m where m.case_id=cs.id and(m.author_id=cs.assignee_id or m.author_id<>cs.requester_id));
alter table support_private.cases alter column sla_calendar set not null;
alter table support_private.cases alter column first_response_due_at set not null;
alter table support_private.cases alter column resolution_due_at set not null;
create function support_private.record_first_response() returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 update support_private.cases set first_response_at=new.created_at where id=new.case_id and first_response_at is null and(new.author_id=assignee_id or new.author_id<>requester_id);
 return new;
end $$;
create trigger support_first_response after insert on support_private.messages for each row execute function support_private.record_first_response();

create function support_private.sla_summary(c support_private.cases,p_now timestamptz default now()) returns jsonb language sql stable set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object('first_response_due_at',c.first_response_due_at,'first_response_at',c.first_response_at,'resolution_due_at',c.resolution_due_at,
 'paused_at',c.paused_at,'timezone',c.sla_calendar->>'timezone',
 'response_state',case when c.first_response_at is not null then case when c.first_response_at<=c.first_response_due_at then 'CUMPLIDO' else 'FUERA_DE_PLAZO' end when c.status='RESUELTO' then 'SIN_RESPUESTA' when p_now>c.first_response_due_at then 'VENCIDO' else 'EN_PLAZO' end,
 'resolution_state',case when c.status='RESUELTO' then case when c.resolved_at<=c.resolution_due_at then 'CUMPLIDO' else 'FUERA_DE_PLAZO' end when c.paused_at is not null then 'PAUSADO' when p_now>c.resolution_due_at then 'VENCIDO' else 'EN_PLAZO' end)
$$;

alter function support_private.action(text,jsonb) rename to core_action;
revoke all on function support_private.core_action(text,jsonb) from public,anon,authenticated,service_role;
create function support_private.action(p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=support_private.guard();result jsonb;st support_private.settings;v_calendar jsonb;level jsonb;v_id bigint;target bigint;c support_private.cases;
 target_user public.users;cat support_private.catalog;v_days jsonb;v_holidays jsonb;uid_name text;
begin
 if p_action='options' then
  result:=support_private.core_action(p_action,p);
  return result||jsonb_build_object('settings',(select to_jsonb(s) from support_private.settings s),
   'serviceLevels',(select jsonb_agg(to_jsonb(l) order by l.response_minutes) from support_private.service_levels l),
   'assignees',coalesce((select jsonb_agg(jsonb_build_object('id',u.user_id,'name',concat_ws(' ',u.first_name,u.last_name),'email',u.email) order by u.first_name,u.last_name) from public.users u where support_private.eligible_assignee(u.user_id)),'[]'::jsonb));
 elsif p_action='settings-save' then
  select * into strict st from support_private.settings for update;
  if coalesce((p->>'revision')::integer,0)<>st.revision then raise exception using errcode='40001',message='La configuración cambió. Actualice antes de guardar.';end if;
  target:=(p->>'default_assignee_id')::bigint;
  if not support_private.eligible_assignee(target) then raise exception 'Seleccione un responsable activo con rol Administrador.';end if;
  v_calendar:=p->'calendar';
  if jsonb_typeof(v_calendar)<>'object' or coalesce(v_calendar->>'timezone','') not in('America/Costa_Rica','America/Guayaquil','America/Bogota','America/Santo_Domingo','America/Guatemala','America/Lima','America/Panama','America/Mexico_City','America/Argentina/Buenos_Aires','America/Sao_Paulo','UTC')
   or coalesce((v_calendar->>'start_minute')::integer,-1) not between 0 and 1439
   or coalesce((v_calendar->>'end_minute')::integer,-1) not between 1 and 1440
   or (v_calendar->>'start_minute')::integer>=(v_calendar->>'end_minute')::integer
   or jsonb_typeof(v_calendar->'workdays')<>'array' or jsonb_typeof(v_calendar->'holidays')<>'array'
  then raise exception 'Revise el horario laboral y la zona horaria.';end if;
  select jsonb_agg(d order by d) into v_days from(select distinct value::integer d from jsonb_array_elements_text(v_calendar->'workdays'))v;
  if coalesce(jsonb_array_length(v_days),0) not between 1 and 7 or exists(select 1 from jsonb_array_elements_text(v_days) d where d::integer not between 1 and 7) then raise exception 'Seleccione al menos un día laboral válido.';end if;
  if jsonb_array_length(v_calendar->'holidays')>1000 then raise exception 'Puede registrar hasta 1000 días no laborables.';end if;
  select coalesce(jsonb_agg(d order by d),'[]'::jsonb) into v_holidays from(select distinct value::date d from jsonb_array_elements_text(v_calendar->'holidays'))v;
  if jsonb_typeof(p->'levels')<>'array' or jsonb_array_length(p->'levels')<>3 or(select count(distinct value->>'priority') from jsonb_array_elements(p->'levels'))<>3 then raise exception 'Configure las tres prioridades.';end if;
  for level in select value from jsonb_array_elements(p->'levels') loop
   update support_private.service_levels set response_minutes=(level->>'response_minutes')::integer,resolution_minutes=(level->>'resolution_minutes')::integer,
    reminder_before_minutes=(level->>'reminder_before_minutes')::integer,reminder_repeat_minutes=(level->>'reminder_repeat_minutes')::integer,
    reminders_enabled=(level->>'reminders_enabled')::boolean,escalate_overdue=(level->>'escalate_overdue')::boolean where priority=level->>'priority';
   if not found then raise exception 'Prioridad inválida.';end if;
  end loop;
  update support_private.settings set owner_email=(select email from public.users where user_id=target),revision=revision+1,
   calendar=jsonb_build_object('timezone',v_calendar->>'timezone','workdays',v_days,'start_minute',(v_calendar->>'start_minute')::integer,'end_minute',(v_calendar->>'end_minute')::integer,'holidays',v_holidays);
  return jsonb_build_object('saved',true);
 elsif p_action='catalog-save' then
  if p->>'kind'='category' and p ? 'assignee_id' then
   target:=nullif(p->>'assignee_id','')::bigint;
   if target is not null and not support_private.eligible_assignee(target) then raise exception 'El responsable debe ser un Administrador activo.';end if;
   if nullif(p->>'id','') is not null then
    select * into cat from support_private.catalog where id=(p->>'id')::bigint and kind='category' for update;
    if cat.id is null or cat.updated_at is distinct from(p->>'updated_at')::timestamptz then raise exception using errcode='40001',message='La categoría cambió. Actualice antes de guardar.';end if;
   end if;
  end if;
  result:=support_private.core_action(p_action,p);
  if p->>'kind'='category' and p ? 'assignee_id' then update support_private.catalog set assignee_id=target where id=(result->>'id')::bigint;end if;return result;
 elsif p_action='list' then
  return jsonb_build_object('cases',coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc,t.id desc) from(
   select cs.id,cs.number,cs.subject,cs.subsidiary_name,cs.requester_name,cs.priority,cs.status,cs.created_at,cs.updated_at,cs.category_name,cs.assignee_id,cs.assignee_email,support_private.sla_summary(cs) sla
   from support_private.cases cs where(coalesce(p->>'scope','inbox')<>'mine' or cs.requester_id=uid)
   and(coalesce(p->>'status','')='' or cs.status=p->>'status') and(coalesce(p->>'priority','')='' or cs.priority=p->>'priority')
   and(nullif(p->>'assignee_id','') is null or cs.assignee_id=(p->>'assignee_id')::bigint)
   and(coalesce(p->>'search','')='' or position(lower(left(p->>'search',150)) in lower(cs.number||' '||cs.subject||' '||cs.requester_name||' '||cs.subsidiary_name))>0)
   order by cs.updated_at desc,cs.id desc limit 50 offset least(100000,greatest(0,coalesce((p->>'offset')::integer,0)))
  )t),'[]'::jsonb),'counts',(select jsonb_build_object('open',count(*) filter(where cs.status<>'RESUELTO'),'progress',count(*) filter(where cs.status='EN_PROCESO'),'resolved',count(*) filter(where cs.status='RESUELTO'),'overdue',count(*) filter(where cs.status not in('RESUELTO','ESPERANDO_USUARIO') and((cs.first_response_at is null and cs.first_response_due_at<now()) or cs.resolution_due_at<now()))) from support_private.cases cs where(coalesce(p->>'scope','inbox')<>'mine' or cs.requester_id=uid) and(nullif(p->>'assignee_id','') is null or cs.assignee_id=(p->>'assignee_id')::bigint)));
 elsif p_action='reassign' then
  select * into c from support_private.cases where id=(p->>'id')::bigint for update;
  if c.id is null then raise exception using errcode='P0002',message='El caso no está disponible.';end if;
  target:=(p->>'assignee_id')::bigint;
  if not support_private.eligible_assignee(target) then raise exception 'Seleccione un Administrador activo.';end if;
  if c.assignee_id=target then return jsonb_build_object('id',c.id,'number',c.number);end if;
  if c.version<>coalesce((p->>'version')::integer,0) then raise exception using errcode='40001',message='El caso cambió. Actualice antes de reasignar.';end if;
  select * into strict target_user from public.users where user_id=target;select concat_ws(' ',first_name,last_name) into uid_name from public.users where user_id=uid;
  update support_private.cases set assignee_id=target,assignee_email=target_user.email,version=version+1,sla_cycle=sla_cycle+1,updated_at=now() where id=c.id;
  insert into support_private.case_events(case_id,actor_id,actor_name,kind,details) values(c.id,uid,uid_name,'REASSIGN',jsonb_build_object('from',c.assignee_email,'to',target_user.email));
  perform support_private.enqueue(c.id,'assign:'||c.id||':'||(c.version+1),'Su caso tiene un nuevo responsable','El responsable asignado es '||concat_ws(' ',target_user.first_name,target_user.last_name)||' ('||target_user.email||'). Los plazos de atención se mantienen.',true);
  return jsonb_build_object('id',c.id,'number',c.number);
 end if;
 result:=support_private.core_action(p_action,p);
 if p_action='get' then
  select * into strict c from support_private.cases where id=(p->>'id')::bigint;
  return result||jsonb_build_object('sla',support_private.sla_summary(c),'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from support_private.case_events e where e.case_id=c.id),'[]'::jsonb));
 end if;return result;
end $$;
create or replace function support_private.enqueue(p_id bigint,p_event text,p_heading text,p_body text,p_owner boolean) returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c support_private.cases;payload jsonb;
begin
 select * into strict c from support_private.cases where id=p_id;
 payload:=jsonb_build_object('id',c.id,'number',c.number,'subject',c.subject,'company',c.subsidiary_name,'requester',c.requester_name,'priority',c.priority,'status',c.status,'heading',p_heading,'body',left(p_body,4000),
  'assignee',c.assignee_email,'first_response_due_at',case when c.first_response_at is null then c.first_response_due_at end,'resolution_due_at',c.resolution_due_at,'timezone',c.sla_calendar->>'timezone');
 insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload) values(c.id,p_event,'SOLICITANTE',c.requester_email,payload);
 if p_owner then insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload)
 values(c.id,p_event,'RESPONSABLE',c.assignee_email,payload||jsonb_build_object('heading',case when p_event like 'create:%' then 'Tiene un nuevo caso en espera de soporte' when p_event like 'assign:%' then 'Tiene un caso de soporte asignado' else 'Un caso de soporte tiene una nueva respuesta' end));end if;
end $$;
revoke all on all tables in schema support_private from public,anon,authenticated,service_role;
revoke all on all sequences in schema support_private from public,anon,authenticated,service_role;
revoke all on all functions in schema support_private from public,anon,authenticated,service_role;
grant execute on function support_private.action(text,jsonb) to authenticated;
create or replace function public.support_action(p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path=pg_catalog,public,pg_temp as $$select support_private.action(p_action,p_payload)$$;

create function public.support_schedule_reminders(p_now timestamptz default now()) returns integer language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c support_private.cases;due_at timestamptz;milestone text;stage text;event text;slot bigint;payload jsonb;recipient text;coordinator text;queued integer:=0;local_time timestamp;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('gentia-support-reminders',0)) then return 0;end if;
 select s.owner_email into coordinator from support_private.settings s join public.users u on lower(u.email)=lower(s.owner_email) where support_private.eligible_assignee(u.user_id);
 for c in select * from support_private.cases where status not in('RESUELTO','ESPERANDO_USUARIO') and sla_reminders_enabled order by id for update skip locked loop
  local_time:=p_now at time zone(c.sla_calendar->>'timezone');
  if not support_private.working_day(local_time::date,c.sla_calendar) or local_time::time<make_time((c.sla_calendar->>'start_minute')::integer/60,(c.sla_calendar->>'start_minute')::integer%60,0)
   or extract(hour from local_time)*60+extract(minute from local_time)>=(c.sla_calendar->>'end_minute')::integer then continue;end if;
  milestone:=case when c.first_response_at is null then 'RESPONSE' else 'RESOLUTION' end;
  due_at:=case when milestone='RESPONSE' then c.first_response_due_at else c.resolution_due_at end;
  if p_now>=due_at then stage:='OVERDUE';slot:=floor(support_private.work_minutes(due_at,p_now,c.sla_calendar)/c.sla_repeat_minutes);
  elsif c.sla_before_minutes>0 and p_now>=support_private.work_add(due_at,-c.sla_before_minutes,c.sla_calendar) then stage:='WARNING';slot:=0;
  else continue;end if;
  select u.email into recipient from public.users u where u.user_id=c.assignee_id and support_private.eligible_assignee(u.user_id);
  recipient:=coalesce(recipient,coordinator);if recipient is null then continue;end if;
  event:='sla:'||c.id||':'||c.sla_cycle||':'||milestone||':'||stage||':'||slot;
  if stage='OVERDUE' then
   update support_private.email_jobs set status='OMITIDO',error='Un recordatorio más reciente reemplazó este aviso pendiente.' where case_id=c.id and is_reminder and reminder_cycle=c.sla_cycle and reminder_milestone=milestone and status in('PENDIENTE','ERROR') and event_key<>event;
  end if;
  payload:=jsonb_build_object('id',c.id,'number',c.number,'subject',c.subject,'company',c.subsidiary_name,'requester',c.requester_name,'priority',c.priority,'status',c.status,
   'heading',case when stage='OVERDUE' then 'Caso de soporte con plazo vencido' else 'Caso de soporte próximo a vencer' end,
   'body',case when milestone='RESPONSE' then 'Está pendiente la primera respuesta del equipo de soporte.' else 'Está pendiente la resolución del caso.' end,
   'due_at',due_at,'timezone',c.sla_calendar->>'timezone','milestone',milestone,'reminder',true);
  insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload,is_reminder,reminder_cycle,reminder_milestone,reminder_stage)
  values(c.id,event,'RESPONSABLE',recipient,payload,true,c.sla_cycle,milestone,stage) on conflict(event_key,recipient_kind) do nothing;
  if found then queued:=queued+1;end if;
  if stage='OVERDUE' and c.sla_escalate and coordinator is not null and lower(coordinator)<>lower(recipient) then
   insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload,is_reminder,reminder_cycle,reminder_milestone,reminder_stage)
   values(c.id,event,'COORDINADOR',coordinator,payload||jsonb_build_object('heading','Seguimiento: caso de soporte vencido'),true,c.sla_cycle,milestone,stage) on conflict(event_key,recipient_kind) do nothing;
   if found then queued:=queued+1;end if;
  end if;
 end loop;return queued;
end $$;

create or replace function public.support_email_claim() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j support_private.email_jobs;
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
 return jsonb_build_object('id',j.id,'lease',j.lease,'recipient',j.recipient,'payload',j.payload);
end $$;
revoke all on function public.support_schedule_reminders(timestamptz) from public,anon,authenticated;
grant execute on function public.support_schedule_reminders(timestamptz) to service_role;
notify pgrst,'reload schema';

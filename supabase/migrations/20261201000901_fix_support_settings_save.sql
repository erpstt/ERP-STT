-- Scope the singleton update explicitly: PostgREST enables the safeupdate guard.
-- Keep the existing session, active Administrator role, revision and input checks.
create or replace function support_private.action(p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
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
   calendar=jsonb_build_object('timezone',v_calendar->>'timezone','workdays',v_days,'start_minute',(v_calendar->>'start_minute')::integer,'end_minute',(v_calendar->>'end_minute')::integer,'holidays',v_holidays) where id=true;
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

revoke all on function support_private.action(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function support_private.action(text,jsonb) to authenticated;
notify pgrst,'reload schema';

// Current official metadata captures as inert data; never execute these sources.
export const supportRpcNames=['support_action','support_dashboard'];
export const allowedSupportMessages=[
  "Adjunto inválido.",
  "Cada motivo debe tener entre 1 y 200 caracteres y corresponder a una fecha registrada.",
  "Configure las tres prioridades.",
  "El elemento no está disponible.",
  "El período de atención supera el límite.",
  "El responsable debe ser un Administrador activo.",
  "El usuario necesita un correo válido.",
  "Identificador de solicitud requerido.",
  "Identificador utilizado en otro caso.",
  "Ingrese código y nombre válidos.",
  "La fecha inicial debe ser anterior o igual a la final.",
  "La fecha inicial no es válida.",
  "Los filtros no son válidos.",
  "No hay un responsable de soporte activo.",
  "Operación de soporte inválida.",
  "Prioridad inválida.",
  "Puede adjuntar hasta tres archivos de 5 MB.",
  "Puede registrar hasta 1000 días no laborables.",
  "Revise el horario laboral y la zona horaria.",
  "Revise los motivos de los días no laborables.",
  "Seleccione al menos un día laboral válido.",
  "Seleccione un Administrador activo.",
  "Seleccione un estado válido.",
  "Seleccione un responsable activo con rol Administrador.",
  "Seleccione un área o categoría válidos.",
  "Seleccione un área y categoría activos."
];
export const supportDefinitionContract=[
  {
    "schema": "public",
    "name": "support_action",
    "identity_arguments": "p_action text, p_payload jsonb",
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql",
    "source": "select support_private.action(p_action,p_payload)",
    "source_md5": "8fb2c6eb47a9da37ff00ca6b3c3dd717",
    "source_sha256": "87aa1b77addf7f0a426da3ed358faefdd0689b4e2755a74545bd58bd49032d5f",
    "source_bytes": 49
  },
  {
    "schema": "public",
    "name": "support_dashboard",
    "identity_arguments": "p_payload jsonb",
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql",
    "source": "select support_private.dashboard(p_payload)",
    "source_md5": "9e71148e4ab27211b444413faf225f54",
    "source_sha256": "4d8e639be562c2d2e41fa205005457c42d3cd665ec0cd3f11c3d85ce4d4bb089",
    "source_bytes": 43
  },
  {
    "schema": "support_private",
    "name": "action",
    "identity_arguments": "p_action text, p jsonb",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare uid bigint:=support_private.requester_identity();result jsonb;u public.users;c support_private.cases;\nbegin\n if public.app_is_admin() then\n  result:=support_private.admin_action(p_action,p);\n  return case when p_action in('options','get') then result||jsonb_build_object('permissions',jsonb_build_object('manage',true,'canCreate',true,'canReply',true)) else result end;\n end if;\n if p_action='options' then\n  select * into strict u from public.users where user_id=uid;\n  return jsonb_build_object('permissions',jsonb_build_object('manage',false,'canCreate',true,'canReply',true),\n   'user',jsonb_build_object('id',uid,'name',concat_ws(' ',u.first_name,u.last_name),'email',u.email),\n   'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'country',coalesce(co.name,'')) order by s.name) from public.subsidiaries s join public.user_subsidiaries us on us.subsidiary_id=s.subsidiary_id and us.user_id=uid left join public.countries co on co.country_id=s.country_id where s.is_active),'[]'::jsonb),\n   'catalogs',coalesce((select jsonb_agg(jsonb_build_object('id',cat.id,'kind',cat.kind,'code',cat.code,'name',cat.name,'active',cat.active) order by cat.kind,cat.name) from support_private.catalog cat where cat.active),'[]'::jsonb));\n elsif p_action='list' then\n  return jsonb_build_object('cases',coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc,t.id desc) from(\n   select cs.id,cs.number,cs.subject,cs.subsidiary_name,cs.requester_name,cs.priority,cs.status,cs.created_at,cs.updated_at,cs.category_name,cs.assignee_email,\n    (select concat_ws(' ',ou.first_name,ou.last_name) from public.users ou where ou.user_id=cs.assignee_id) assignee_name,support_private.sla_summary(cs) sla\n   from support_private.cases cs where cs.requester_id=uid\n   and(coalesce(p->>'status','')='' or cs.status=p->>'status') and(coalesce(p->>'priority','')='' or cs.priority=p->>'priority')\n   and(coalesce(p->>'search','')='' or position(lower(left(p->>'search',150)) in lower(cs.number||' '||cs.subject||' '||cs.subsidiary_name))>0)\n   order by cs.updated_at desc,cs.id desc limit 50 offset least(100000,greatest(0,coalesce((p->>'offset')::integer,0)))\n  )t),'[]'::jsonb),'counts',(select jsonb_build_object('open',count(*) filter(where cs.status<>'RESUELTO'),'progress',count(*) filter(where cs.status='EN_PROCESO'),'resolved',count(*) filter(where cs.status='RESUELTO'),'overdue',count(*) filter(where cs.status not in('RESUELTO','ESPERANDO_USUARIO') and((cs.first_response_at is null and cs.first_response_due_at<now()) or cs.resolution_due_at<now()))) from support_private.cases cs where cs.requester_id=uid));\n elsif p_action in('create','reply','lookup','file') then\n  return support_private.core_action(p_action,p);\n elsif p_action='get' then\n  -- The core guard verifies ownership before returning any message or attachment.\n  result:=support_private.core_action('get',p);\n  select * into strict c from support_private.cases where id=(p->>'id')::bigint and requester_id=uid;\n  return result||jsonb_build_object('case',(result->'case')-'request_id'-'sla_escalate'-'sla_reminders_enabled'-'sla_before_minutes'-'sla_repeat_minutes'||jsonb_build_object('assignee_name',(select concat_ws(' ',ou.first_name,ou.last_name) from public.users ou where ou.user_id=c.assignee_id)),\n   'messages',coalesce((select jsonb_agg(value-'request_id'-'author_id' order by (value->>'id')::bigint) from jsonb_array_elements(result->'messages')),'[]'::jsonb),\n   'notifications','[]'::jsonb,'sla',support_private.sla_summary(c),\n   'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'actor_name',e.actor_name,'details',e.details,'created_at',e.created_at) order by e.id) from support_private.case_events e where e.case_id=c.id),'[]'::jsonb),\n   'permissions',jsonb_build_object('manage',false,'canCreate',true,'canReply',true));\n end if;\n raise exception using errcode='42501',message='Esta opción está reservada a la administración de Soporte.';\nend ",
    "source_md5": "2384b88ec70d03fb336d3cc090106537",
    "source_sha256": "c4ad1b52edbf3f0b01827592fa216618fe04c81850e862a8d624b71255535cf2",
    "source_bytes": 4013
  },
  {
    "schema": "support_private",
    "name": "dashboard",
    "identity_arguments": "p jsonb",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare uid bigint:=support_private.guard();tz text;date_from date;date_to date;chart_start date;chart_end date;grain text;result jsonb;\nbegin\n select calendar->>'timezone' into strict tz from support_private.settings;\n if p is null or jsonb_typeof(p)<>'object' then raise exception 'Los filtros no son válidos.';end if;\n if nullif(p->>'date_from','') is not null then\n  if p->>'date_from' !~ '^\\d{4}-\\d{2}-\\d{2}$' then raise exception 'La fecha inicial no es válida.';end if;\n  date_from:=(p->>'date_from')::date;\n end if;\n date_to:=coalesce(nullif(p->>'date_to','')::date,(now() at time zone tz)::date);\n if date_from>date_to then raise exception 'La fecha inicial debe ser anterior o igual a la final.';end if;\n if nullif(p->>'priority','') is not null and p->>'priority' not in('ALTA','MEDIA','BAJA') then raise exception 'Prioridad inválida.';end if;\n chart_end:=date_to;chart_start:=coalesce(date_from,(select min((created_at at time zone tz)::date) from support_private.cases),date_to-29);\n if chart_start>chart_end then chart_start:=chart_end-29;end if;\n if chart_end-chart_start<=45 then grain:='day';\n elsif chart_end-chart_start<=180 then grain:='week';chart_start:=date_trunc('week',chart_start::timestamp)::date;\n else grain:='month';chart_start:=greatest(date_trunc('month',chart_start::timestamp)::date,(date_trunc('month',chart_end::timestamp)-interval '23 months')::date);end if;\n with filtered as materialized(\n  select cs.*,(cs.created_at at time zone tz)::date created_day,\n   cs.status<>'RESUELTO' pending,\n   cs.status not in('RESUELTO','ESPERANDO_USUARIO') and((cs.first_response_at is null and cs.first_response_due_at<now()) or cs.resolution_due_at<now()) overdue,\n   case when cs.first_response_at is not null then support_private.work_minutes(cs.created_at,cs.first_response_at,cs.sla_calendar)/60 end response_hours,\n   case when cs.status='RESUELTO' and cs.resolved_at is not null then\n    case when cs.resolved_at<=cs.resolution_due_at then greatest(0,cs.sla_resolution_minutes-support_private.work_minutes(cs.resolved_at,cs.resolution_due_at,cs.sla_calendar))\n    else cs.sla_resolution_minutes+support_private.work_minutes(cs.resolution_due_at,cs.resolved_at,cs.sla_calendar) end/60 end resolution_hours\n  from support_private.cases cs\n  where(date_from is null or cs.created_at>=(date_from::timestamp at time zone tz)) and cs.created_at<((date_to+1)::timestamp at time zone tz)\n   and(nullif(p->>'subsidiary_id','') is null or cs.subsidiary_id=(p->>'subsidiary_id')::bigint)\n   and(nullif(p->>'area_id','') is null or cs.area_id=(p->>'area_id')::bigint)\n   and(nullif(p->>'category_id','') is null or cs.category_id=(p->>'category_id')::bigint)\n   and(nullif(p->>'assignee_id','') is null or cs.assignee_id=(p->>'assignee_id')::bigint)\n   and(nullif(p->>'priority','') is null or cs.priority=p->>'priority')\n ),summary as(\n  select count(*) total,count(*) filter(where status='RESUELTO') resolved,count(*) filter(where pending) pending,\n   count(*) filter(where status='NUEVO') new,count(*) filter(where status='EN_PROCESO') in_progress,count(*) filter(where status='ESPERANDO_USUARIO') waiting,\n   count(*) filter(where overdue) overdue,count(*) filter(where pending and priority='ALTA') high_priority,\n   count(*) filter(where first_response_at is not null) response_count,\n   count(*) filter(where first_response_at<=first_response_due_at) response_on_time,\n   count(*) filter(where status='RESUELTO' and resolved_at is not null) resolution_count,\n   count(*) filter(where status='RESUELTO' and resolved_at<=resolution_due_at) resolution_on_time,\n   round(avg(response_hours),2) average_response_hours,round(avg(resolution_hours),2) average_resolution_hours\n  from filtered\n ),states as(select s.code,coalesce(count(f.id),0) total from unnest(array['NUEVO','EN_PROCESO','ESPERANDO_USUARIO','RESUELTO']) with ordinality s(code,ord) left join filtered f on f.status=s.code group by s.code,s.ord order by s.ord),\n areas as(select f.area_id id,coalesce(max(cat.name),max(f.area_name)) name,count(*) total,count(*) filter(where pending) pending,count(*) filter(where overdue) overdue from filtered f left join support_private.catalog cat on cat.id=f.area_id group by f.area_id),\n categories as(select f.category_id id,coalesce(max(cat.name),max(f.category_name)) name,count(*) total,count(*) filter(where pending) pending,count(*) filter(where overdue) overdue from filtered f left join support_private.catalog cat on cat.id=f.category_id group by f.category_id),\n priorities as(select pr.code,count(f.id) total,count(f.id) filter(where f.pending) pending,count(f.id) filter(where not f.pending) resolved from unnest(array['ALTA','MEDIA','BAJA']) with ordinality pr(code,ord) left join filtered f on f.priority=pr.code group by pr.code,pr.ord order by pr.ord),\n owners as(select f.assignee_id id,coalesce(nullif(max(concat_ws(' ',u.first_name,u.last_name)),''),max(f.assignee_email)) name,max(f.assignee_email) email,count(*) total,count(*) filter(where pending) pending,count(*) filter(where overdue) overdue,count(*) filter(where not pending) resolved from filtered f left join public.users u on u.user_id=f.assignee_id group by f.assignee_id),\n aging as(select b.id,b.label,count(f.id) total from(values(0,'Menos de 1 día',0,1),(1,'1 a 3 días',1,4),(2,'4 a 7 días',4,8),(3,'8 a 14 días',8,15),(4,'15 días o más',15,1000000)) b(id,label,lower_day,upper_day)\n  left join filtered f on f.pending and extract(epoch from(now()-f.created_at))/86400>=b.lower_day and extract(epoch from(now()-f.created_at))/86400<b.upper_day group by b.id,b.label order by b.id),\n series as(select d::date bucket,count(f.id) total from generate_series(date_trunc(grain,chart_start::timestamp),date_trunc(grain,chart_end::timestamp),case grain when'day'then interval '1 day'when'week'then interval '1 week'else interval '1 month'end)d\n  left join filtered f on date_trunc(grain,f.created_day::timestamp)=d group by d order by d),\n attention as(select id,number,subject,subsidiary_name,assignee_email,priority,status,created_at,overdue from filtered where pending order by overdue desc,(priority='ALTA') desc,created_at,id limit 8)\n select jsonb_build_object(\n  'summary',(select to_jsonb(s)||jsonb_build_object('resolution_rate',round(100.0*s.resolved/nullif(s.total,0),1),'response_compliance',round(100.0*s.response_on_time/nullif(s.response_count,0),1),'resolution_compliance',round(100.0*s.resolution_on_time/nullif(s.resolution_count,0),1)) from summary s),\n  'states',coalesce((select jsonb_agg(to_jsonb(s)) from states s),'[]'::jsonb),\n  'areas',coalesce((select jsonb_agg(to_jsonb(a) order by a.total desc,a.name) from areas a),'[]'::jsonb),\n  'categories',coalesce((select jsonb_agg(to_jsonb(c) order by c.total desc,c.name) from categories c),'[]'::jsonb),\n  'priorities',coalesce((select jsonb_agg(to_jsonb(pr)) from priorities pr),'[]'::jsonb),\n  'assignees',coalesce((select jsonb_agg(to_jsonb(o) order by o.pending desc,o.overdue desc,o.name) from owners o),'[]'::jsonb),\n  'aging',coalesce((select jsonb_agg(to_jsonb(a)) from aging a),'[]'::jsonb),\n  'series',coalesce((select jsonb_agg(to_jsonb(s)) from series s),'[]'::jsonb),\n  'attention',coalesce((select jsonb_agg(to_jsonb(a) order by a.overdue desc,(a.priority='ALTA') desc,a.created_at,a.id) from attention a),'[]'::jsonb),\n  'meta',jsonb_build_object('as_of',now(),'timezone',tz,'date_from',date_from,'date_to',date_to,'chart_from',chart_start,'chart_to',chart_end,'grain',grain),\n  'options',jsonb_build_object(\n   'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'active',s.is_active) order by s.name) from public.subsidiaries s where exists(select 1 from support_private.cases cs where cs.subsidiary_id=s.subsidiary_id) or exists(select 1 from public.user_subsidiaries us where us.subsidiary_id=s.subsidiary_id and us.user_id=uid)),'[]'::jsonb),\n   'areas',(select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active) order by c.name) from support_private.catalog c where c.kind='area'),\n   'categories',(select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active) order by c.name) from support_private.catalog c where c.kind='category'),\n   'assignees',coalesce((select jsonb_agg(jsonb_build_object('id',u.user_id,'name',concat_ws(' ',u.first_name,u.last_name),'active',u.is_active) order by u.first_name,u.last_name) from public.users u where support_private.eligible_assignee(u.user_id) or exists(select 1 from support_private.cases cs where cs.assignee_id=u.user_id)),'[]'::jsonb)\n  )\n ) into result;\n return result||jsonb_build_object('csat',support_private.csat_metrics((select array_agg(cs.id)from support_private.cases cs\n where(date_from is null or cs.created_at>=(date_from::timestamp at time zone tz))and cs.created_at<((date_to+1)::timestamp at time zone tz)\n and(nullif(p->>'subsidiary_id','')is null or cs.subsidiary_id=(p->>'subsidiary_id')::bigint)\n and(nullif(p->>'area_id','')is null or cs.area_id=(p->>'area_id')::bigint)\n and(nullif(p->>'category_id','')is null or cs.category_id=(p->>'category_id')::bigint)\n and(nullif(p->>'assignee_id','')is null or cs.assignee_id=(p->>'assignee_id')::bigint)\n and(nullif(p->>'priority','')is null or cs.priority=p->>'priority')),support_private.csat_now()));\nend ",
    "source_md5": "04c09d1b078cd4098579e04bddeda126",
    "source_sha256": "0265921a07f0ecbb504c4013c3d494574b5925d64ddedde63ba3e69ec4d53c0e",
    "source_bytes": 9302
  },
  {
    "schema": "support_private",
    "name": "admin_action",
    "identity_arguments": "p_action text, p jsonb",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare uid bigint:=support_private.guard();result jsonb;st support_private.settings;v_calendar jsonb;level jsonb;v_id bigint;target bigint;c support_private.cases;\n target_user public.users;cat support_private.catalog;v_days jsonb;v_holidays jsonb;v_reasons jsonb;uid_name text;v_catalogs jsonb;\nbegin\n if p_action='options' then\n  result:=support_private.core_action(p_action,p);\n  with catalog_usage as(\n   select catalog_id,count(distinct case_id) n from(\n    select id case_id,area_id catalog_id from support_private.cases\n    union all select id,category_id from support_private.cases\n   )refs group by catalog_id\n  )select coalesce(jsonb_agg(to_jsonb(ct)||jsonb_build_object('case_count',coalesce(cu.n,0),'can_delete',coalesce(cu.n,0)=0) order by ct.kind,ct.name),'[]'::jsonb) into v_catalogs\n   from support_private.catalog ct left join catalog_usage cu on cu.catalog_id=ct.id;\n  return result||jsonb_build_object('catalogs',v_catalogs,'settings',(select to_jsonb(s) from support_private.settings s),\n   'serviceLevels',(select jsonb_agg(to_jsonb(l) order by l.response_minutes) from support_private.service_levels l),\n   'assignees',coalesce((select jsonb_agg(jsonb_build_object('id',u.user_id,'name',concat_ws(' ',u.first_name,u.last_name),'email',u.email) order by u.first_name,u.last_name) from public.users u where support_private.eligible_assignee(u.user_id)),'[]'::jsonb));\n elsif p_action='catalog-delete' then\n  if coalesce(p->>'kind','') not in('area','category') or coalesce(p->>'id','') !~ '^[1-9][0-9]{0,17}$' then raise exception 'Seleccione un área o categoría válidos.';end if;\n  select * into cat from support_private.catalog where id=(p->>'id')::bigint and kind=p->>'kind' for update;\n  if not found then raise exception using errcode='P0002',message='El elemento ya no está disponible.';end if;\n  if cat.updated_at is distinct from(p->>'updated_at')::timestamptz then raise exception using errcode='40001',message='El elemento cambió. Actualice el catálogo antes de eliminarlo.';end if;\n  if exists(select 1 from support_private.cases cs where cs.area_id=cat.id or cs.category_id=cat.id) then raise exception using errcode='23503',message='No se puede eliminar porque tiene casos asociados. Puede inactivarlo.';end if;\n  -- The row lock and the existing non-deferrable foreign keys protect against\n  -- a concurrent case insertion; no cascade or case/history mutation is used.\n  delete from support_private.catalog where id=cat.id and updated_at=cat.updated_at;\n  if not found then raise exception using errcode='40001',message='El elemento cambió. Actualice el catálogo antes de eliminarlo.';end if;\n  return jsonb_build_object('deleted',true,'id',cat.id);\n elsif p_action='settings-save' then\n  select * into strict st from support_private.settings for update;\n  if coalesce((p->>'revision')::integer,0)<>st.revision then raise exception using errcode='40001',message='La configuración cambió. Actualice antes de guardar.';end if;\n  target:=(p->>'default_assignee_id')::bigint;\n  if not support_private.eligible_assignee(target) then raise exception 'Seleccione un responsable activo con rol Administrador.';end if;\n  v_calendar:=p->'calendar';\n  if jsonb_typeof(v_calendar)<>'object' or coalesce(v_calendar->>'timezone','') not in('America/Costa_Rica','America/Guayaquil','America/Bogota','America/Santo_Domingo','America/Guatemala','America/Lima','America/Panama','America/Mexico_City','America/Argentina/Buenos_Aires','America/Sao_Paulo','UTC')\n   or coalesce((v_calendar->>'start_minute')::integer,-1) not between 0 and 1439\n   or coalesce((v_calendar->>'end_minute')::integer,-1) not between 1 and 1440\n   or (v_calendar->>'start_minute')::integer>=(v_calendar->>'end_minute')::integer\n   or jsonb_typeof(v_calendar->'workdays')<>'array' or jsonb_typeof(v_calendar->'holidays')<>'array'\n  then raise exception 'Revise el horario laboral y la zona horaria.';end if;\n  select jsonb_agg(d order by d) into v_days from(select distinct value::integer d from jsonb_array_elements_text(v_calendar->'workdays'))v;\n  if coalesce(jsonb_array_length(v_days),0) not between 1 and 7 or exists(select 1 from jsonb_array_elements_text(v_days) d where d::integer not between 1 and 7) then raise exception 'Seleccione al menos un día laboral válido.';end if;\n  if jsonb_array_length(v_calendar->'holidays')>1000 then raise exception 'Puede registrar hasta 1000 días no laborables.';end if;\n  select coalesce(jsonb_agg(d order by d),'[]'::jsonb) into v_holidays from(select distinct value::date d from jsonb_array_elements_text(v_calendar->'holidays'))v;\n  v_reasons:=case when v_calendar ? 'holiday_reasons' then v_calendar->'holiday_reasons' else coalesce(st.calendar->'holiday_reasons','{}'::jsonb) end;\n  if jsonb_typeof(v_reasons) is distinct from 'object' then raise exception 'Revise los motivos de los días no laborables.';end if;\n  if exists(select 1 from jsonb_each(v_reasons) e where jsonb_typeof(e.value)<>'string' or length(trim(e.value#>>'{}')) not between 1 and 200\n   or e.key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (v_calendar ? 'holiday_reasons' and not(v_holidays ? e.key))) then raise exception 'Cada motivo debe tener entre 1 y 200 caracteres y corresponder a una fecha registrada.';end if;\n  select coalesce(jsonb_object_agg(e.key,trim(e.value#>>'{}')),'{}'::jsonb) into v_reasons from jsonb_each(v_reasons)e where v_holidays ? e.key;\n  if jsonb_typeof(p->'levels')<>'array' or jsonb_array_length(p->'levels')<>3 or(select count(distinct value->>'priority') from jsonb_array_elements(p->'levels'))<>3 then raise exception 'Configure las tres prioridades.';end if;\n  for level in select value from jsonb_array_elements(p->'levels') loop\n   update support_private.service_levels set response_minutes=(level->>'response_minutes')::integer,resolution_minutes=(level->>'resolution_minutes')::integer,\n    reminder_before_minutes=(level->>'reminder_before_minutes')::integer,reminder_repeat_minutes=(level->>'reminder_repeat_minutes')::integer,\n    reminders_enabled=(level->>'reminders_enabled')::boolean,escalate_overdue=(level->>'escalate_overdue')::boolean where priority=level->>'priority';\n   if not found then raise exception 'Prioridad inválida.';end if;\n  end loop;\n  update support_private.settings set owner_email=(select email from public.users where user_id=target),revision=revision+1,\n   calendar=jsonb_build_object('timezone',v_calendar->>'timezone','workdays',v_days,'start_minute',(v_calendar->>'start_minute')::integer,'end_minute',(v_calendar->>'end_minute')::integer,'holidays',v_holidays,'holiday_reasons',v_reasons) where id=true;\n  return jsonb_build_object('saved',true);\n elsif p_action='catalog-save' then\n  if p->>'kind'='category' and p ? 'assignee_id' then\n   target:=nullif(p->>'assignee_id','')::bigint;\n   if target is not null and not support_private.eligible_assignee(target) then raise exception 'El responsable debe ser un Administrador activo.';end if;\n   if nullif(p->>'id','') is not null then\n    select * into cat from support_private.catalog where id=(p->>'id')::bigint and kind='category' for update;\n    if cat.id is null or cat.updated_at is distinct from(p->>'updated_at')::timestamptz then raise exception using errcode='40001',message='La categoría cambió. Actualice antes de guardar.';end if;\n   end if;\n  end if;\n  result:=support_private.core_action(p_action,p);\n  if p->>'kind'='category' and p ? 'assignee_id' then update support_private.catalog set assignee_id=target where id=(result->>'id')::bigint;end if;return result;\n elsif p_action='list' then\n  return jsonb_build_object('cases',coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc,t.id desc) from(\n   select cs.id,cs.number,cs.subject,cs.subsidiary_name,cs.requester_name,cs.priority,cs.status,cs.created_at,cs.updated_at,cs.category_name,cs.assignee_id,cs.assignee_email,support_private.sla_summary(cs) sla\n   from support_private.cases cs where(coalesce(p->>'scope','inbox')<>'mine' or cs.requester_id=uid)\n   and(coalesce(p->>'status','')='' or cs.status=p->>'status') and(coalesce(p->>'priority','')='' or cs.priority=p->>'priority')\n   and(nullif(p->>'assignee_id','') is null or cs.assignee_id=(p->>'assignee_id')::bigint)\n   and(coalesce(p->>'search','')='' or position(lower(left(p->>'search',150)) in lower(cs.number||' '||cs.subject||' '||cs.requester_name||' '||cs.subsidiary_name))>0)\n   order by cs.updated_at desc,cs.id desc limit 50 offset least(100000,greatest(0,coalesce((p->>'offset')::integer,0)))\n  )t),'[]'::jsonb),'counts',(select jsonb_build_object('open',count(*) filter(where cs.status<>'RESUELTO'),'progress',count(*) filter(where cs.status='EN_PROCESO'),'resolved',count(*) filter(where cs.status='RESUELTO'),'overdue',count(*) filter(where cs.status not in('RESUELTO','ESPERANDO_USUARIO') and((cs.first_response_at is null and cs.first_response_due_at<now()) or cs.resolution_due_at<now()))) from support_private.cases cs where(coalesce(p->>'scope','inbox')<>'mine' or cs.requester_id=uid) and(nullif(p->>'assignee_id','') is null or cs.assignee_id=(p->>'assignee_id')::bigint)));\n elsif p_action='reassign' then\n  select * into c from support_private.cases where id=(p->>'id')::bigint for update;\n  if c.id is null then raise exception using errcode='P0002',message='El caso no está disponible.';end if;\n  target:=(p->>'assignee_id')::bigint;\n  if not support_private.eligible_assignee(target) then raise exception 'Seleccione un Administrador activo.';end if;\n  if c.assignee_id=target then return jsonb_build_object('id',c.id,'number',c.number);end if;\n  if c.version<>coalesce((p->>'version')::integer,0) then raise exception using errcode='40001',message='El caso cambió. Actualice antes de reasignar.';end if;\n  select * into strict target_user from public.users where user_id=target;select concat_ws(' ',first_name,last_name) into uid_name from public.users where user_id=uid;\n  update support_private.cases set assignee_id=target,assignee_email=target_user.email,version=version+1,sla_cycle=sla_cycle+1,updated_at=now() where id=c.id;\n  insert into support_private.case_events(case_id,actor_id,actor_name,kind,details) values(c.id,uid,uid_name,'REASSIGN',jsonb_build_object('from',c.assignee_email,'to',target_user.email));\n  perform support_private.enqueue(c.id,'assign:'||c.id||':'||(c.version+1),'Su caso tiene un nuevo responsable','El responsable asignado es '||concat_ws(' ',target_user.first_name,target_user.last_name)||' ('||target_user.email||'). Los plazos de atención se mantienen.',true);\n  return jsonb_build_object('id',c.id,'number',c.number);\n end if;\n result:=support_private.core_action(p_action,p);\n if p_action='get' then\n  select * into strict c from support_private.cases where id=(p->>'id')::bigint;\n  return result||jsonb_build_object('sla',support_private.sla_summary(c),'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from support_private.case_events e where e.case_id=c.id),'[]'::jsonb));\n end if;return result;\nend ",
    "source_md5": "e094f01a17da5ab3df4c0af697a7e79e",
    "source_sha256": "837b1bd4e2018226fc72bde57efd5325dcf8747a6868cb6438e2be7fdb1fa85e",
    "source_bytes": 10973
  },
  {
    "schema": "support_private",
    "name": "core_action",
    "identity_arguments": "p_action text, p jsonb",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare uid bigint:=support_private.requester_identity();is_manager boolean:=public.app_is_admin();u public.users;c support_private.cases;sub record;a support_private.catalog;cat support_private.catalog;\n rid uuid;mid bigint;owner public.users;old text;v_status text;result jsonb;v_id bigint;\nbegin\n select * into strict u from public.users where user_id=uid;\n if not is_manager and p_action not in('create','lookup','get','file','reply') then raise exception using errcode='42501',message='Operación de administración no autorizada.';end if;\n if p_action='options' then\n  return jsonb_build_object('user',jsonb_build_object('id',uid,'name',concat_ws(' ',u.first_name,u.last_name),'email',u.email),\n   'owner',(select owner_email from support_private.settings),\n   'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'country',coalesce(co.name,'')) order by s.name) from public.subsidiaries s join public.user_subsidiaries us on us.subsidiary_id=s.subsidiary_id and us.user_id=uid left join public.countries co on co.country_id=s.country_id where s.is_active),'[]'::jsonb),\n   'catalogs',coalesce((select jsonb_agg(to_jsonb(t) order by t.kind,t.name) from support_private.catalog t),'[]'::jsonb));\n elsif p_action='catalog-save' then\n  if p->>'kind' not in ('area','category') or coalesce(length(trim(p->>'name')),0) not between 2 and 150 or coalesce(p->>'code','') !~ '^[A-Z0-9 /_-]{1,30}$' then raise exception 'Ingrese código y nombre válidos.';end if;\n  if nullif(p->>'id','') is null then\n   insert into support_private.catalog(kind,code,name,active) values(p->>'kind',trim(p->>'code'),trim(p->>'name'),coalesce((p->>'active')::boolean,true)) returning id into v_id;\n  else\n   update support_private.catalog set code=trim(p->>'code'),name=trim(p->>'name'),active=coalesce((p->>'active')::boolean,true),updated_at=now() where id=(p->>'id')::bigint and kind=p->>'kind' returning id into v_id;\n   if v_id is null then raise exception 'El elemento no está disponible.';end if;\n  end if;\n  return jsonb_build_object('id',v_id);\n elsif p_action='list' then\n  return jsonb_build_object('cases',coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc,t.id desc) from (\n   select id,number,subject,subsidiary_name,requester_name,priority,status,created_at,updated_at,category_name from support_private.cases\n   where (coalesce(p->>'scope','inbox')<>'mine' or requester_id=uid)\n   and (coalesce(p->>'status','')='' or status=p->>'status')\n   and (coalesce(p->>'priority','')='' or priority=p->>'priority')\n   and (coalesce(p->>'search','')='' or position(lower(left(p->>'search',150)) in lower(number||' '||subject||' '||requester_name||' '||subsidiary_name))>0)\n   order by updated_at desc,id desc limit 50 offset least(100000,greatest(0,coalesce((p->>'offset')::integer,0)))\n  )t),'[]'::jsonb), 'counts',(select jsonb_build_object('open',count(*) filter(where status<>'RESUELTO'),'progress',count(*) filter(where status='EN_PROCESO'),'resolved',count(*) filter(where status='RESUELTO')) from support_private.cases where coalesce(p->>'scope','inbox')<>'mine' or requester_id=uid));\n elsif p_action='lookup' then\n  select cs.* into c from support_private.cases cs where cs.request_id=(p->>'request_id')::uuid and cs.requester_id=uid;\n  if not found then select cs.* into c from support_private.messages m join support_private.cases cs on cs.id=m.case_id where m.request_id=(p->>'request_id')::uuid and m.author_id=uid and(is_manager or cs.requester_id=uid);end if;\n  return case when c.id is null then 'null'::jsonb else jsonb_build_object('id',c.id,'number',c.number) end;\n elsif p_action='create' then\n  rid:=(p->>'request_id')::uuid;\n  if rid is null then raise exception 'Identificador de solicitud requerido.';end if;\n  perform pg_advisory_xact_lock(hashtextextended(rid::text,0));\n  select * into c from support_private.cases where request_id=rid;\n  if found then if c.requester_id<>uid then raise exception using errcode='42501',message='Solicitud no autorizada.';end if;return jsonb_build_object('id',c.id,'number',c.number);end if;\n  select sb.subsidiary_id,sb.name,coalesce(co.name,'') country into sub from public.subsidiaries sb join public.user_subsidiaries us on us.subsidiary_id=sb.subsidiary_id and us.user_id=uid left join public.countries co on co.country_id=sb.country_id where sb.subsidiary_id=(p->>'subsidiary_id')::bigint and sb.is_active;\n  if not found then raise exception using errcode='42501',message='La subsidiaria no está autorizada.';end if;\n  select * into a from support_private.catalog where id=(p->>'area_id')::bigint and kind='area' and active;\n  select * into cat from support_private.catalog where id=(p->>'category_id')::bigint and kind='category' and active;\n  if a.id is null or cat.id is null then raise exception 'Seleccione un área y categoría activos.';end if;\n  select ou.* into owner from public.users ou join support_private.settings st on lower(st.owner_email)=lower(ou.email) where ou.is_active;\n  if owner.user_id is null then raise exception 'No hay un responsable de soporte activo.';end if;\n  if u.email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\\.[^[:space:]@,;<>]+$' then raise exception 'El usuario necesita un correo válido.';end if;\n  insert into support_private.cases(request_id,subsidiary_id,subsidiary_name,country_name,area_id,area_name,category_id,category_name,subject,description,priority,requester_id,requester_name,requester_email,assignee_id,assignee_email)\n  values(rid,sub.subsidiary_id,sub.name,sub.country,a.id,a.name,cat.id,cat.name,trim(p->>'subject'),trim(p->>'description'),coalesce(p->>'priority','MEDIA'),uid,concat_ws(' ',u.first_name,u.last_name),u.email,owner.user_id,owner.email) returning * into c;\n  perform support_private.attach(c.id,null,uid,rid,coalesce(p->'files','[]'::jsonb));\n  perform support_private.enqueue(c.id,'create:'||rid,'Su caso de soporte fue creado',c.description,true);\n  return jsonb_build_object('id',c.id,'number',c.number);\n end if;\n if p_action='reply' then\n  rid:=(p->>'request_id')::uuid;if rid is null then raise exception 'Identificador de solicitud requerido.';end if;\n  perform pg_advisory_xact_lock(hashtextextended(rid::text,0));\n  select cs.* into c from support_private.messages m join support_private.cases cs on cs.id=m.case_id where m.request_id=rid and m.author_id=uid and(is_manager or cs.requester_id=uid);\n  if found then if c.id<>(p->>'id')::bigint then raise exception 'Identificador utilizado en otro caso.';end if;return jsonb_build_object('id',c.id,'number',c.number);end if;\n end if;\n select * into c from support_private.cases where id=(p->>'id')::bigint for update;\n if not found or(not is_manager and c.requester_id<>uid) then raise exception using errcode='P0002',message='El caso no está disponible.';end if;\n -- Staff may attend the shared inbox; other roles may access only cases they created.\n if not(is_manager or c.requester_id=uid) then raise exception using errcode='42501',message='Caso no autorizado.';end if;\n if p_action='get' then\n  return jsonb_build_object('case',to_jsonb(c),'messages',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from support_private.messages m where m.case_id=c.id),'[]'::jsonb),\n   'attachments',coalesce((select jsonb_agg(to_jsonb(f)-'object_path' order by f.id) from support_private.attachments f where f.case_id=c.id),'[]'::jsonb),\n   'notifications',coalesce((select jsonb_agg(jsonb_build_object('recipient',j.recipient,'kind',j.recipient_kind,'status',j.status,'error',j.error,'created_at',j.created_at) order by j.created_at desc) from support_private.email_jobs j where j.case_id=c.id),'[]'::jsonb));\n elsif p_action='file' then\n  select to_jsonb(f) into result from support_private.attachments f where f.id=(p->>'file_id')::bigint and f.case_id=c.id;\n  if result is null then raise exception using errcode='P0002',message='El adjunto no está disponible.';end if;return result;\n elsif p_action='reply' then\n  if c.version<>coalesce((p->>'version')::integer,0) then raise exception using errcode='40001',message='El caso cambió. Actualice el detalle antes de responder.';end if;\n  old:=c.status;v_status:=case when not is_manager then case when c.status in('ESPERANDO_USUARIO','RESUELTO') then 'EN_PROCESO' else c.status end else coalesce(p->>'status',c.status) end;\n  if v_status not in ('EN_PROCESO','ESPERANDO_USUARIO','RESUELTO') and not(not is_manager and v_status='NUEVO') then raise exception 'Seleccione un estado válido.';end if;\n  insert into support_private.messages(case_id,request_id,author_id,author_name,body,old_status,new_status) values(c.id,rid,uid,concat_ws(' ',u.first_name,u.last_name),trim(p->>'body'),old,v_status) returning id into mid;\n  perform support_private.attach(c.id,mid,uid,rid,coalesce(p->'files','[]'::jsonb));\n  update support_private.cases set status=v_status,updated_at=now(),version=version+1,resolved_at=case when v_status='RESUELTO' then now() else null end where id=c.id;\n  perform support_private.enqueue(c.id,'reply:'||rid,case when old='RESUELTO' and v_status<>'RESUELTO' then 'Su caso de soporte fue reabierto' when v_status='RESUELTO' then 'Su caso de soporte fue resuelto' else 'Su caso de soporte fue actualizado' end,trim(p->>'body'),uid<>c.assignee_id);\n  return jsonb_build_object('id',c.id,'number',c.number);\n end if;\n raise exception 'Operación de soporte inválida.';\nend ",
    "source_md5": "db014bf1f6e02f36d874b6bbc5f06efb",
    "source_sha256": "3f574a2b8e9786c23877de179a0cc37ee9ddba95723b41679543170f6be3ba5e",
    "source_bytes": 9381
  },
  {
    "schema": "support_private",
    "name": "eligible_assignee",
    "identity_arguments": "p_id bigint",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql",
    "source": "\n select exists(select 1 from public.users u where u.user_id=p_id and u.is_active and u.email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\\.[^[:space:]@,;<>]+$'\n and exists(select 1 from public.user_roles ur join public.roles r using(role_id) where ur.user_id=u.user_id and lower(r.role_name) in('administrador','administrator','admin'))\n and exists(select 1 from public.user_subsidiaries us join public.subsidiaries s using(subsidiary_id) where us.user_id=u.user_id and s.is_active))\n",
    "source_md5": "39f2f935553fe6df07cdfc6f9b3bb423",
    "source_sha256": "f6df2d091c34f5d31d6d76d48478841e6b7e6f2bd505d89858160fa7e75aebd2",
    "source_bytes": 482
  },
  {
    "schema": "support_private",
    "name": "guard",
    "identity_arguments": "",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\nbegin\n perform asset_posting_private.identity();\n if not public.app_is_admin() then raise exception using errcode='42501',message='Soporte está disponible únicamente para Administrador durante las pruebas.';end if;\n if not exists(select 1 from public.users where user_id=public.app_user_id() and is_active) then raise exception using errcode='42501',message='Usuario no autorizado.';end if;\n return public.app_user_id();\nend ",
    "source_md5": "2d29ddff2e1443abf20dcc3835ab752b",
    "source_sha256": "c288c10321ee6665c95ede883d1f3cc1e9104839467b8e3316547c0ed910e21e",
    "source_bytes": 428
  },
  {
    "schema": "support_private",
    "name": "requester_identity",
    "identity_arguments": "",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare uid bigint:=public.app_user_id();\nbegin\n perform asset_posting_private.identity();\n if uid is null or not exists(select 1 from public.users where user_id=uid and is_active)\n  or not exists(select 1 from public.user_roles where user_id=uid and role_id=public.app_active_role_id())\n then raise exception using errcode='42501',message='Debe utilizar una sesión activa con un rol y una subsidiaria autorizados.';end if;\n return uid;\nend ",
    "source_md5": "299a65bc1471ac7d388fbf79f7bd3191",
    "source_sha256": "2eeca6e558c456b46f063eeaf8bee7135433abefa5dc5f3eac113bfd6646a654",
    "source_bytes": 443
  },
  {
    "schema": "support_private",
    "name": "sla_summary",
    "identity_arguments": "c support_private.cases, p_now timestamp with time zone",
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql",
    "source": "\n select jsonb_build_object('first_response_due_at',c.first_response_due_at,'first_response_at',c.first_response_at,'resolution_due_at',c.resolution_due_at,\n 'paused_at',c.paused_at,'timezone',c.sla_calendar->>'timezone',\n 'response_state',case when c.first_response_at is not null then case when c.first_response_at<=c.first_response_due_at then 'CUMPLIDO' else 'FUERA_DE_PLAZO' end when c.status='RESUELTO' then 'SIN_RESPUESTA' when p_now>c.first_response_due_at then 'VENCIDO' else 'EN_PLAZO' end,\n 'resolution_state',case when c.status='RESUELTO' then case when c.resolved_at<=c.resolution_due_at then 'CUMPLIDO' else 'FUERA_DE_PLAZO' end when c.paused_at is not null then 'PAUSADO' when p_now>c.resolution_due_at then 'VENCIDO' else 'EN_PLAZO' end)\n",
    "source_md5": "33d2ad0eea4ff8a38cf586d850079e62",
    "source_sha256": "668dd7fd58740129012ee45e59dfaaea6a9c5260bcc103fddc6d3acaf2f4ca7c",
    "source_bytes": 754
  },
  {
    "schema": "support_private",
    "name": "work_minutes",
    "identity_arguments": "p_from timestamp with time zone, p_to timestamp with time zone, p_calendar jsonb",
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare tz text:=p_calendar->>'timezone';d date:=(p_from at time zone tz)::date;last_day date:=(p_to at time zone tz)::date;\n start_at timestamptz;end_at timestamptz;total numeric:=0;\nbegin\n if p_from is null or p_to is null or p_to<=p_from then return 0;end if;\n if last_day-d>10000 then raise exception 'El período de atención supera el límite.';end if;\n while d<=last_day loop\n  if support_private.working_day(d,p_calendar) then\n   start_at:=greatest(p_from,(d::timestamp+make_interval(mins=>(p_calendar->>'start_minute')::integer)) at time zone tz);\n   end_at:=least(p_to,(d::timestamp+make_interval(mins=>(p_calendar->>'end_minute')::integer)) at time zone tz);\n   total:=total+greatest(0,extract(epoch from(end_at-start_at))/60);\n  end if;d:=d+1;\n end loop;return total;\nend ",
    "source_md5": "19a65e99e1013f212e5bc700dc0ec3ec",
    "source_sha256": "c42df00c774ac0bba0c0db61af931d0bf5828caccf16ed030d65262ac8a0f878",
    "source_bytes": 785
  },
  {
    "schema": "support_private",
    "name": "attach",
    "identity_arguments": "p_case bigint, p_message bigint, p_uid bigint, p_request uuid, p_files jsonb",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare f jsonb;path text;\nbegin\n if jsonb_typeof(p_files)<>'array' or jsonb_array_length(p_files)>3 then raise exception 'Puede adjuntar hasta tres archivos de 5 MB.';end if;\n for f in select value from jsonb_array_elements(p_files) loop\n  path:=f->>'path';\n  if path is null or path !~ ('^'||p_uid::text||'/'||p_request::text||'/[0-2]-[a-f0-9]{64}\\.(pdf|png|jpg|jpeg|docx|xlsx|txt|csv)$')\n   or coalesce(length(f->>'name'),0) not between 1 and 255 or (f->>'name') ~ '[[:cntrl:]/\\\\]'\n   or coalesce(f->>'mime','') not in ('application/pdf','image/png','image/jpeg','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/plain','text/csv')\n   or coalesce((f->>'size')::integer,0) not between 1 and 5242880\n  then raise exception 'Adjunto inválido.';end if;\n  insert into support_private.attachments(case_id,message_id,name,mime,size,object_path) values(p_case,p_message,f->>'name',f->>'mime',(f->>'size')::integer,path);\n end loop;\nend ",
    "source_md5": "51c940547b47d4c8ec7f8a435b959203",
    "source_sha256": "cd3c99be27675f96f147bc11fbb65409fbeda85787e96ab61ab7c22c03624bc9",
    "source_bytes": 1031
  },
  {
    "schema": "support_private",
    "name": "enqueue",
    "identity_arguments": "p_id bigint, p_event text, p_heading text, p_body text, p_owner boolean",
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql",
    "source": "\ndeclare c support_private.cases;payload jsonb;owner_name text;event_type text;\nbegin\n select * into strict c from support_private.cases where id=p_id;\n select nullif(btrim(concat_ws(' ',first_name,last_name)),'') into owner_name from public.users where user_id=c.assignee_id;\n event_type:=case when p_event like 'create:%' then 'CREATE' when p_event like 'assign:%' then 'ASSIGN' else 'REPLY' end;\n payload:=jsonb_build_object('id',c.id,'number',c.number,'subject',c.subject,'company',c.subsidiary_name,'requester',c.requester_name,'priority',c.priority,'status',c.status,'heading',p_heading,'body',left(p_body,4000),\n  'assignee',c.assignee_email,'assignee_email',c.assignee_email,'assignee_name',owner_name,'event_type',event_type,\n  'first_response_due_at',case when c.first_response_at is null then c.first_response_due_at end,'resolution_due_at',c.resolution_due_at,'timezone',c.sla_calendar->>'timezone');\n insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload) values(c.id,p_event,'SOLICITANTE',c.requester_email,payload||jsonb_build_object('audience','SOLICITANTE'));\n if p_owner then\n  insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload)\n  values(c.id,p_event,'RESPONSABLE',c.assignee_email,payload||jsonb_build_object('audience','RESPONSABLE','heading',case when event_type='CREATE' then 'Tiene un nuevo caso en espera de soporte' when event_type='ASSIGN' then 'Tiene un caso de soporte asignado' else 'Un caso de soporte tiene una nueva respuesta' end));\n end if;\nend ",
    "source_md5": "d42625b63c94f22c615cf8ae35ccf7bc",
    "source_sha256": "67d128eb723a082a0e13fc0eab5acf5a156119d43e8a94e81ba28dc5daae8b2f",
    "source_bytes": 1555
  },
  {
    "schema": "support_private",
    "name": "working_day",
    "identity_arguments": "p_day date, p_calendar jsonb",
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql",
    "source": "\n select exists(select 1 from jsonb_array_elements_text(p_calendar->'workdays') d where d::integer=extract(isodow from p_day)::integer)\n and not exists(select 1 from jsonb_array_elements_text(p_calendar->'holidays') h where h::date=p_day)\n",
    "source_md5": "c915e7b357b824bc1b096ed3f99a6763",
    "source_sha256": "662df0979bcf34f1b48216ee7839f71d7ad43c750e7d6cf8dee14941ebe49138",
    "source_bytes": 239
  }
];

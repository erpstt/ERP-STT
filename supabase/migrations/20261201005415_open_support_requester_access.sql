-- Personal support is available to every active ERP user with a valid assigned role.
-- Shared management, catalogs, routing, settings and dashboard remain Administrator-only.
create function support_private.requester_identity() returns bigint language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=public.app_user_id();
begin
 perform asset_posting_private.identity();
 if uid is null or not exists(select 1 from public.users where user_id=uid and is_active)
  or not exists(select 1 from public.user_roles where user_id=uid and role_id=public.app_active_role_id())
 then raise exception using errcode='42501',message='Debe utilizar una sesión activa con un rol y una subsidiaria autorizados.';end if;
 return uid;
end $$;

alter function support_private.action(text,jsonb) rename to admin_action;
revoke all on function support_private.admin_action(text,jsonb) from public,anon,authenticated,service_role;

create or replace function support_private.core_action(p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=support_private.requester_identity();is_manager boolean:=public.app_is_admin();u public.users;c support_private.cases;sub record;a support_private.catalog;cat support_private.catalog;
 rid uuid;mid bigint;owner public.users;old text;v_status text;result jsonb;v_id bigint;
begin
 select * into strict u from public.users where user_id=uid;
 if not is_manager and p_action not in('create','lookup','get','file','reply') then raise exception using errcode='42501',message='Operación de administración no autorizada.';end if;
 if p_action='options' then
  return jsonb_build_object('user',jsonb_build_object('id',uid,'name',concat_ws(' ',u.first_name,u.last_name),'email',u.email),
   'owner',(select owner_email from support_private.settings),
   'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'country',coalesce(co.name,'')) order by s.name) from public.subsidiaries s join public.user_subsidiaries us on us.subsidiary_id=s.subsidiary_id and us.user_id=uid left join public.countries co on co.country_id=s.country_id where s.is_active),'[]'::jsonb),
   'catalogs',coalesce((select jsonb_agg(to_jsonb(t) order by t.kind,t.name) from support_private.catalog t),'[]'::jsonb));
 elsif p_action='catalog-save' then
  if p->>'kind' not in ('area','category') or coalesce(length(trim(p->>'name')),0) not between 2 and 150 or coalesce(p->>'code','') !~ '^[A-Z0-9 /_-]{1,30}$' then raise exception 'Ingrese código y nombre válidos.';end if;
  if nullif(p->>'id','') is null then
   insert into support_private.catalog(kind,code,name,active) values(p->>'kind',trim(p->>'code'),trim(p->>'name'),coalesce((p->>'active')::boolean,true)) returning id into v_id;
  else
   update support_private.catalog set code=trim(p->>'code'),name=trim(p->>'name'),active=coalesce((p->>'active')::boolean,true),updated_at=now() where id=(p->>'id')::bigint and kind=p->>'kind' returning id into v_id;
   if v_id is null then raise exception 'El elemento no está disponible.';end if;
  end if;
  return jsonb_build_object('id',v_id);
 elsif p_action='list' then
  return jsonb_build_object('cases',coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc,t.id desc) from (
   select id,number,subject,subsidiary_name,requester_name,priority,status,created_at,updated_at,category_name from support_private.cases
   where (coalesce(p->>'scope','inbox')<>'mine' or requester_id=uid)
   and (coalesce(p->>'status','')='' or status=p->>'status')
   and (coalesce(p->>'priority','')='' or priority=p->>'priority')
   and (coalesce(p->>'search','')='' or position(lower(left(p->>'search',150)) in lower(number||' '||subject||' '||requester_name||' '||subsidiary_name))>0)
   order by updated_at desc,id desc limit 50 offset least(100000,greatest(0,coalesce((p->>'offset')::integer,0)))
  )t),'[]'::jsonb), 'counts',(select jsonb_build_object('open',count(*) filter(where status<>'RESUELTO'),'progress',count(*) filter(where status='EN_PROCESO'),'resolved',count(*) filter(where status='RESUELTO')) from support_private.cases where coalesce(p->>'scope','inbox')<>'mine' or requester_id=uid));
 elsif p_action='lookup' then
  select cs.* into c from support_private.cases cs where cs.request_id=(p->>'request_id')::uuid and cs.requester_id=uid;
  if not found then select cs.* into c from support_private.messages m join support_private.cases cs on cs.id=m.case_id where m.request_id=(p->>'request_id')::uuid and m.author_id=uid and(is_manager or cs.requester_id=uid);end if;
  return case when c.id is null then 'null'::jsonb else jsonb_build_object('id',c.id,'number',c.number) end;
 elsif p_action='create' then
  rid:=(p->>'request_id')::uuid;
  if rid is null then raise exception 'Identificador de solicitud requerido.';end if;
  perform pg_advisory_xact_lock(hashtextextended(rid::text,0));
  select * into c from support_private.cases where request_id=rid;
  if found then if c.requester_id<>uid then raise exception using errcode='42501',message='Solicitud no autorizada.';end if;return jsonb_build_object('id',c.id,'number',c.number);end if;
  select sb.subsidiary_id,sb.name,coalesce(co.name,'') country into sub from public.subsidiaries sb join public.user_subsidiaries us on us.subsidiary_id=sb.subsidiary_id and us.user_id=uid left join public.countries co on co.country_id=sb.country_id where sb.subsidiary_id=(p->>'subsidiary_id')::bigint and sb.is_active;
  if not found then raise exception using errcode='42501',message='La subsidiaria no está autorizada.';end if;
  select * into a from support_private.catalog where id=(p->>'area_id')::bigint and kind='area' and active;
  select * into cat from support_private.catalog where id=(p->>'category_id')::bigint and kind='category' and active;
  if a.id is null or cat.id is null then raise exception 'Seleccione un área y categoría activos.';end if;
  select ou.* into owner from public.users ou join support_private.settings st on lower(st.owner_email)=lower(ou.email) where ou.is_active;
  if owner.user_id is null then raise exception 'No hay un responsable de soporte activo.';end if;
  if u.email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$' then raise exception 'El usuario necesita un correo válido.';end if;
  insert into support_private.cases(request_id,subsidiary_id,subsidiary_name,country_name,area_id,area_name,category_id,category_name,subject,description,priority,requester_id,requester_name,requester_email,assignee_id,assignee_email)
  values(rid,sub.subsidiary_id,sub.name,sub.country,a.id,a.name,cat.id,cat.name,trim(p->>'subject'),trim(p->>'description'),coalesce(p->>'priority','MEDIA'),uid,concat_ws(' ',u.first_name,u.last_name),u.email,owner.user_id,owner.email) returning * into c;
  perform support_private.attach(c.id,null,uid,rid,coalesce(p->'files','[]'::jsonb));
  perform support_private.enqueue(c.id,'create:'||rid,'Su caso de soporte fue creado',c.description,true);
  return jsonb_build_object('id',c.id,'number',c.number);
 end if;
 if p_action='reply' then
  rid:=(p->>'request_id')::uuid;if rid is null then raise exception 'Identificador de solicitud requerido.';end if;
  perform pg_advisory_xact_lock(hashtextextended(rid::text,0));
  select cs.* into c from support_private.messages m join support_private.cases cs on cs.id=m.case_id where m.request_id=rid and m.author_id=uid and(is_manager or cs.requester_id=uid);
  if found then if c.id<>(p->>'id')::bigint then raise exception 'Identificador utilizado en otro caso.';end if;return jsonb_build_object('id',c.id,'number',c.number);end if;
 end if;
 select * into c from support_private.cases where id=(p->>'id')::bigint for update;
 if not found or(not is_manager and c.requester_id<>uid) then raise exception using errcode='P0002',message='El caso no está disponible.';end if;
 -- Staff may attend the shared inbox; other roles may access only cases they created.
 if not(is_manager or c.requester_id=uid) then raise exception using errcode='42501',message='Caso no autorizado.';end if;
 if p_action='get' then
  return jsonb_build_object('case',to_jsonb(c),'messages',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from support_private.messages m where m.case_id=c.id),'[]'::jsonb),
   'attachments',coalesce((select jsonb_agg(to_jsonb(f)-'object_path' order by f.id) from support_private.attachments f where f.case_id=c.id),'[]'::jsonb),
   'notifications',coalesce((select jsonb_agg(jsonb_build_object('recipient',j.recipient,'kind',j.recipient_kind,'status',j.status,'error',j.error,'created_at',j.created_at) order by j.created_at desc) from support_private.email_jobs j where j.case_id=c.id),'[]'::jsonb));
 elsif p_action='file' then
  select to_jsonb(f) into result from support_private.attachments f where f.id=(p->>'file_id')::bigint and f.case_id=c.id;
  if result is null then raise exception using errcode='P0002',message='El adjunto no está disponible.';end if;return result;
 elsif p_action='reply' then
  if c.version<>coalesce((p->>'version')::integer,0) then raise exception using errcode='40001',message='El caso cambió. Actualice el detalle antes de responder.';end if;
  old:=c.status;v_status:=case when not is_manager then case when c.status in('ESPERANDO_USUARIO','RESUELTO') then 'EN_PROCESO' else c.status end else coalesce(p->>'status',c.status) end;
  if v_status not in ('EN_PROCESO','ESPERANDO_USUARIO','RESUELTO') and not(not is_manager and v_status='NUEVO') then raise exception 'Seleccione un estado válido.';end if;
  insert into support_private.messages(case_id,request_id,author_id,author_name,body,old_status,new_status) values(c.id,rid,uid,concat_ws(' ',u.first_name,u.last_name),trim(p->>'body'),old,v_status) returning id into mid;
  perform support_private.attach(c.id,mid,uid,rid,coalesce(p->'files','[]'::jsonb));
  update support_private.cases set status=v_status,updated_at=now(),version=version+1,resolved_at=case when v_status='RESUELTO' then now() else null end where id=c.id;
  perform support_private.enqueue(c.id,'reply:'||rid,case when old='RESUELTO' and v_status<>'RESUELTO' then 'Su caso de soporte fue reabierto' when v_status='RESUELTO' then 'Su caso de soporte fue resuelto' else 'Su caso de soporte fue actualizado' end,trim(p->>'body'),uid<>c.assignee_id);
  return jsonb_build_object('id',c.id,'number',c.number);
 end if;
 raise exception 'Operación de soporte inválida.';
end $$;


create function support_private.action(p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=support_private.requester_identity();result jsonb;u public.users;c support_private.cases;
begin
 if public.app_is_admin() then
  result:=support_private.admin_action(p_action,p);
  return case when p_action in('options','get') then result||jsonb_build_object('permissions',jsonb_build_object('manage',true,'canCreate',true,'canReply',true)) else result end;
 end if;
 if p_action='options' then
  select * into strict u from public.users where user_id=uid;
  return jsonb_build_object('permissions',jsonb_build_object('manage',false,'canCreate',true,'canReply',true),
   'user',jsonb_build_object('id',uid,'name',concat_ws(' ',u.first_name,u.last_name),'email',u.email),
   'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'country',coalesce(co.name,'')) order by s.name) from public.subsidiaries s join public.user_subsidiaries us on us.subsidiary_id=s.subsidiary_id and us.user_id=uid left join public.countries co on co.country_id=s.country_id where s.is_active),'[]'::jsonb),
   'catalogs',coalesce((select jsonb_agg(jsonb_build_object('id',cat.id,'kind',cat.kind,'code',cat.code,'name',cat.name,'active',cat.active) order by cat.kind,cat.name) from support_private.catalog cat where cat.active),'[]'::jsonb));
 elsif p_action='list' then
  return jsonb_build_object('cases',coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc,t.id desc) from(
   select cs.id,cs.number,cs.subject,cs.subsidiary_name,cs.requester_name,cs.priority,cs.status,cs.created_at,cs.updated_at,cs.category_name,cs.assignee_email,
    (select concat_ws(' ',ou.first_name,ou.last_name) from public.users ou where ou.user_id=cs.assignee_id) assignee_name,support_private.sla_summary(cs) sla
   from support_private.cases cs where cs.requester_id=uid
   and(coalesce(p->>'status','')='' or cs.status=p->>'status') and(coalesce(p->>'priority','')='' or cs.priority=p->>'priority')
   and(coalesce(p->>'search','')='' or position(lower(left(p->>'search',150)) in lower(cs.number||' '||cs.subject||' '||cs.subsidiary_name))>0)
   order by cs.updated_at desc,cs.id desc limit 50 offset least(100000,greatest(0,coalesce((p->>'offset')::integer,0)))
  )t),'[]'::jsonb),'counts',(select jsonb_build_object('open',count(*) filter(where cs.status<>'RESUELTO'),'progress',count(*) filter(where cs.status='EN_PROCESO'),'resolved',count(*) filter(where cs.status='RESUELTO'),'overdue',count(*) filter(where cs.status not in('RESUELTO','ESPERANDO_USUARIO') and((cs.first_response_at is null and cs.first_response_due_at<now()) or cs.resolution_due_at<now()))) from support_private.cases cs where cs.requester_id=uid));
 elsif p_action in('create','reply','lookup','file') then
  return support_private.core_action(p_action,p);
 elsif p_action='get' then
  -- The core guard verifies ownership before returning any message or attachment.
  result:=support_private.core_action('get',p);
  select * into strict c from support_private.cases where id=(p->>'id')::bigint and requester_id=uid;
  return result||jsonb_build_object('case',(result->'case')-'request_id'-'sla_escalate'-'sla_reminders_enabled'-'sla_before_minutes'-'sla_repeat_minutes'||jsonb_build_object('assignee_name',(select concat_ws(' ',ou.first_name,ou.last_name) from public.users ou where ou.user_id=c.assignee_id)),
   'messages',coalesce((select jsonb_agg(value-'request_id'-'author_id' order by (value->>'id')::bigint) from jsonb_array_elements(result->'messages')),'[]'::jsonb),
   'notifications','[]'::jsonb,'sla',support_private.sla_summary(c),
   'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'actor_name',e.actor_name,'details',e.details,'created_at',e.created_at) order by e.id) from support_private.case_events e where e.case_id=c.id),'[]'::jsonb),
   'permissions',jsonb_build_object('manage',false,'canCreate',true,'canReply',true));
 end if;
 raise exception using errcode='42501',message='Esta opción está reservada a la administración de Soporte.';
end $$;

create or replace function support_private.record_first_response() returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.app_is_admin() then
  update support_private.cases set first_response_at=new.created_at where id=new.case_id and first_response_at is null and(new.author_id=assignee_id or new.author_id<>requester_id);
 end if;
 return new;
end $$;

revoke all on all functions in schema support_private from public,anon,authenticated,service_role;
grant execute on function support_private.action(text,jsonb),support_private.dashboard(jsonb) to authenticated;
create or replace function public.support_action(p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path=pg_catalog,public,pg_temp as $$select support_private.action(p_action,p_payload)$$;
revoke all on function public.support_action(text,jsonb) from public,anon,service_role;
grant execute on function public.support_action(text,jsonb) to authenticated;
notify pgrst,'reload schema';

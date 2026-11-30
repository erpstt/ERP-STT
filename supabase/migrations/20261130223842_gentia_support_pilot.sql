-- Gentia support pilot. Deliberately restricted to the active Administrator role.
create schema if not exists support_private;
revoke all on schema support_private from public,anon,authenticated;
create table support_private.catalog (
 id bigint generated always as identity primary key,
 kind text not null check(kind in ('area','category')),
 code text not null check(length(code) between 1 and 30),
 name text not null check(length(name) between 2 and 150),
 active boolean not null default true,
 updated_at timestamptz not null default now(),
 unique(kind,code)
);
create unique index support_catalog_name on support_private.catalog(kind,lower(name));
create table support_private.settings (
 id boolean primary key default true check(id),
 owner_email text not null
);
insert into support_private.settings values(true,'danny.valderrama@grupostt.com');
insert into support_private.catalog(kind,code,name) values
 ('area','ADC HRO','Administración de la cuenta HRO'),('area','ADC PPO','Administración de la cuenta PPO'),
 ('area','ASL','Asesoría Legal'),('area','COM','Comercial'),('area','COMU','Comunicación'),
 ('area','CON','Contabilidad'),('area','CXC','Cuentas por Cobrar'),('area','CXP','Cuentas por Pagar'),
 ('area','EDN HRO','Elaboración de la Nómina HRO'),('area','EDN PPO','Elaboración de la Nómina PPO'),
 ('area','ECR','Ética y Cumplimiento Regulatorio'),('area','FIN','Finanzas'),('area','GES','Gestión de la Calidad'),
 ('area','IMPL','Implementación de la Nómina'),('area','PYD','Planificación y Dirección'),
 ('area','REC','Reclutamiento y Selección'),('area','RRHH','Recursos Humanos'),('area','SEI','Seguridad de la Información'),
 ('area','SST','Seguridad y Salud'),('area','SIF/IT','Sistemas de Información'),('area','TES','Tesorería'),
 ('area','UPR','Unidad de Proyectos'),
 ('category','ERROR','Error o falla del sistema'),('category','CONSULTA','Consulta funcional'),
 ('category','MEJORA','Mejora del sistema'),('category','ACCESOS','Accesos y permisos'),
 ('category','DATOS','Datos o reportes'),('category','OTRO','Otro');
create table support_private.cases (
 id bigint generated always as identity primary key,
 number text generated always as ('GNT-SOP-'||lpad(id::text,7,'0')) stored unique,
 request_id uuid not null unique,
 subsidiary_id bigint not null references public.subsidiaries(subsidiary_id),
 subsidiary_name text not null,country_name text not null,
 area_id bigint not null references support_private.catalog(id),area_name text not null,
 category_id bigint not null references support_private.catalog(id),category_name text not null,
 subject text not null check(length(subject) between 3 and 150),
 description text not null check(length(description) between 10 and 20000),
 priority text not null check(priority in ('ALTA','MEDIA','BAJA')),
 status text not null default 'NUEVO' check(status in ('NUEVO','EN_PROCESO','ESPERANDO_USUARIO','RESUELTO')),
 requester_id bigint not null references public.users(user_id),requester_name text not null,requester_email text not null,
 assignee_id bigint not null references public.users(user_id),assignee_email text not null,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 resolved_at timestamptz,version integer not null default 1
);
create index support_case_status on support_private.cases(status,updated_at desc);
create index support_case_requester on support_private.cases(requester_id,created_at desc);
create table support_private.messages (
 id bigint generated always as identity primary key,case_id bigint not null references support_private.cases(id),
 request_id uuid not null unique,author_id bigint not null references public.users(user_id),
 author_name text not null,body text not null check(length(body) between 2 and 20000),
 old_status text not null,new_status text not null,created_at timestamptz not null default now()
);
create index support_messages_case on support_private.messages(case_id,id);
create table support_private.attachments (
 id bigint generated always as identity primary key,case_id bigint not null references support_private.cases(id),
 message_id bigint references support_private.messages(id),name text not null,mime text not null,
 size integer not null check(size between 1 and 5242880),object_path text not null unique,
 created_at timestamptz not null default now()
);
create index support_attachments_case on support_private.attachments(case_id,id);
create table support_private.email_jobs (
 id uuid primary key default gen_random_uuid(),case_id bigint not null references support_private.cases(id),
 event_key text not null,recipient_kind text not null,recipient text not null,payload jsonb not null,
 status text not null default 'PENDIENTE' check(status in ('PENDIENTE','ENVIANDO','ENVIADO','ERROR','INCIERTO')),
 attempts integer not null default 0,lease uuid,lease_until timestamptz,
 available_at timestamptz not null default now(),created_at timestamptz not null default now(),
 sent_at timestamptz,message_id text,error text,unique(event_key,recipient_kind)
);
create index support_email_pending on support_private.email_jobs(available_at) where status in ('PENDIENTE','ERROR','ENVIANDO');
alter table support_private.catalog enable row level security;
alter table support_private.settings enable row level security;
alter table support_private.cases enable row level security;
alter table support_private.messages enable row level security;
alter table support_private.attachments enable row level security;
alter table support_private.email_jobs enable row level security;
revoke all on all tables in schema support_private from public,anon,authenticated,service_role;
revoke all on all sequences in schema support_private from public,anon,authenticated,service_role;

create function support_private.guard() returns bigint language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform asset_posting_private.identity();
 if not public.app_is_admin() then raise exception using errcode='42501',message='Soporte está disponible únicamente para Administrador durante las pruebas.';end if;
 if not exists(select 1 from public.users where user_id=public.app_user_id() and is_active) then raise exception using errcode='42501',message='Usuario no autorizado.';end if;
 return public.app_user_id();
end $$;

create function support_private.attach(p_case bigint,p_message bigint,p_uid bigint,p_request uuid,p_files jsonb) returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare f jsonb;path text;
begin
 if jsonb_typeof(p_files)<>'array' or jsonb_array_length(p_files)>3 then raise exception 'Puede adjuntar hasta tres archivos de 5 MB.';end if;
 for f in select value from jsonb_array_elements(p_files) loop
  path:=f->>'path';
  if path is null or path !~ ('^'||p_uid::text||'/'||p_request::text||'/[0-2]-[a-f0-9]{64}\.(pdf|png|jpg|jpeg|docx|xlsx|txt|csv)$')
   or coalesce(length(f->>'name'),0) not between 1 and 255 or (f->>'name') ~ '[[:cntrl:]/\\]'
   or coalesce(f->>'mime','') not in ('application/pdf','image/png','image/jpeg','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/plain','text/csv')
   or coalesce((f->>'size')::integer,0) not between 1 and 5242880
  then raise exception 'Adjunto inválido.';end if;
  insert into support_private.attachments(case_id,message_id,name,mime,size,object_path) values(p_case,p_message,f->>'name',f->>'mime',(f->>'size')::integer,path);
 end loop;
end $$;

create function support_private.enqueue(p_id bigint,p_event text,p_heading text,p_body text,p_owner boolean) returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c support_private.cases;payload jsonb;
begin
 select * into strict c from support_private.cases where id=p_id;
 payload:=jsonb_build_object('id',c.id,'number',c.number,'subject',c.subject,'company',c.subsidiary_name,'requester',c.requester_name,'priority',c.priority,'status',c.status,'heading',p_heading,'body',left(p_body,4000));
 insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload) values(c.id,p_event,'SOLICITANTE',c.requester_email,payload);
 if p_owner then insert into support_private.email_jobs(case_id,event_key,recipient_kind,recipient,payload)
 values(c.id,p_event,'RESPONSABLE',c.assignee_email,payload||jsonb_build_object('heading',case when p_event like 'create:%' then 'Tiene un nuevo caso en espera de soporte' else 'Un caso de soporte tiene una nueva respuesta' end));end if;
end $$;

create function support_private.action(p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=support_private.guard();u public.users;c support_private.cases;sub record;a support_private.catalog;cat support_private.catalog;
 rid uuid;mid bigint;owner public.users;old text;v_status text;result jsonb;v_id bigint;
begin
 select * into strict u from public.users where user_id=uid;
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
  if not found then select cs.* into c from support_private.messages m join support_private.cases cs on cs.id=m.case_id where m.request_id=(p->>'request_id')::uuid and m.author_id=uid;end if;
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
  select cs.* into c from support_private.messages m join support_private.cases cs on cs.id=m.case_id where m.request_id=rid and m.author_id=uid;
  if found then if c.id<>(p->>'id')::bigint then raise exception 'Identificador utilizado en otro caso.';end if;return jsonb_build_object('id',c.id,'number',c.number);end if;
 end if;
 select * into c from support_private.cases where id=(p->>'id')::bigint for update;
 if not found then raise exception using errcode='P0002',message='El caso no está disponible.';end if;
 -- Pilot administrators can work the shared inbox. Preserve this case-level boundary when opening to other roles.
 if not(public.app_is_admin() or c.requester_id=uid or c.assignee_id=uid) then raise exception using errcode='42501',message='Caso no autorizado.';end if;
 if p_action='get' then
  return jsonb_build_object('case',to_jsonb(c),'messages',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from support_private.messages m where m.case_id=c.id),'[]'::jsonb),
   'attachments',coalesce((select jsonb_agg(to_jsonb(f)-'object_path' order by f.id) from support_private.attachments f where f.case_id=c.id),'[]'::jsonb),
   'notifications',coalesce((select jsonb_agg(jsonb_build_object('recipient',j.recipient,'kind',j.recipient_kind,'status',j.status,'error',j.error,'created_at',j.created_at) order by j.created_at desc) from support_private.email_jobs j where j.case_id=c.id),'[]'::jsonb));
 elsif p_action='file' then
  select to_jsonb(f) into result from support_private.attachments f where f.id=(p->>'file_id')::bigint and f.case_id=c.id;
  if result is null then raise exception using errcode='P0002',message='El adjunto no está disponible.';end if;return result;
 elsif p_action='reply' then
  if c.version<>coalesce((p->>'version')::integer,0) then raise exception using errcode='40001',message='El caso cambió. Actualice el detalle antes de responder.';end if;
  old:=c.status;v_status:=coalesce(p->>'status',c.status);
  if v_status not in ('EN_PROCESO','ESPERANDO_USUARIO','RESUELTO') then raise exception 'Seleccione un estado válido.';end if;
  insert into support_private.messages(case_id,request_id,author_id,author_name,body,old_status,new_status) values(c.id,rid,uid,concat_ws(' ',u.first_name,u.last_name),trim(p->>'body'),old,v_status) returning id into mid;
  perform support_private.attach(c.id,mid,uid,rid,coalesce(p->'files','[]'::jsonb));
  update support_private.cases set status=v_status,updated_at=now(),version=version+1,resolved_at=case when v_status='RESUELTO' then now() else null end where id=c.id;
  perform support_private.enqueue(c.id,'reply:'||rid,case when old='RESUELTO' and v_status<>'RESUELTO' then 'Su caso de soporte fue reabierto' when v_status='RESUELTO' then 'Su caso de soporte fue resuelto' else 'Su caso de soporte fue actualizado' end,trim(p->>'body'),uid<>c.assignee_id);
  return jsonb_build_object('id',c.id,'number',c.number);
 end if;
 raise exception 'Operación de soporte inválida.';
end $$;
create function public.support_action(p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path=pg_catalog,public,pg_temp as $$select support_private.action(p_action,p_payload)$$;
-- The wrapper needs only schema usage and execute on the guarded entry point; no table access.
grant usage on schema support_private to authenticated;
revoke all on all functions in schema support_private from public,anon,authenticated,service_role;
grant execute on function support_private.action(text,jsonb) to authenticated;
revoke all on function public.support_action(text,jsonb) from public,anon,service_role;
grant execute on function public.support_action(text,jsonb) to authenticated;

create function public.support_email_claim() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j support_private.email_jobs;
begin
 update support_private.email_jobs set status='INCIERTO',error='El envío no pudo confirmarse. Revise el servidor de correo antes de reenviar.' where status='ENVIANDO' and lease_until<now();
 select * into j from support_private.email_jobs where (status='PENDIENTE' or(status='ERROR' and attempts<3)) and available_at<=now() order by available_at for update skip locked limit 1;
 if not found then return null;end if;
 update support_private.email_jobs set status='ENVIANDO',attempts=attempts+1,lease=gen_random_uuid(),lease_until=now()+interval '3 minutes' where id=j.id returning * into j;
 return jsonb_build_object('id',j.id,'lease',j.lease,'recipient',j.recipient,'payload',j.payload);
end $$;
create function public.support_email_finish(p_id uuid,p_lease uuid,p_status text,p_message text,p_error text) returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_status not in ('ENVIADO','ERROR','INCIERTO') then raise exception 'Estado inválido.';end if;
 update support_private.email_jobs set status=p_status,sent_at=case when p_status='ENVIADO' then now() end,message_id=left(p_message,255),error=left(p_error,500),available_at=now()+interval '5 minutes' where id=p_id and lease=p_lease and status='ENVIANDO' and lease_until>now();
 return found;
end $$;
revoke all on function public.support_email_claim(),public.support_email_finish(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.support_email_claim(),public.support_email_finish(uuid,uuid,text,text,text) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('gentia-support','gentia-support',false,5242880,array['application/pdf','image/png','image/jpeg','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/plain','text/csv']);
-- No storage.objects policies: private objects are served only after an authorized case lookup.

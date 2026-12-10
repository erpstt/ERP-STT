-- Quality reporting uses the existing Support administrator guard and SMTP worker.
create table support_private.quality_settings(
 id boolean primary key default true check(id),
 recipient text not null default 'danny.valderrama@grupostt.com',
 enabled boolean not null default true,
 updated_at timestamptz not null default now()
);
insert into support_private.quality_settings(id) values(true);
create table support_private.quality_jobs(
 id uuid primary key default gen_random_uuid(), request_key text not null unique,
 month date not null, cutoff timestamptz not null, recipient text not null,
 status text not null default 'PENDIENTE' check(status in('PENDIENTE','ENVIANDO','ENVIADO','ERROR','INCIERTO')),
 snapshot jsonb, lease uuid, lease_until timestamptz, created_at timestamptz not null default now(),
 sent_at timestamptz, message_id text, error text
);
alter table support_private.quality_settings enable row level security;
alter table support_private.quality_jobs enable row level security;
revoke all on support_private.quality_settings,support_private.quality_jobs from public,anon,authenticated,service_role;

create function support_private.quality_data(p_month date,p_cutoff timestamptz) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_start timestamptz:=p_month::timestamp at time zone 'America/Costa_Rica';
 v_end timestamptz:=(p_month+interval '1 month')::timestamp at time zone 'America/Costa_Rica';
 result jsonb;
begin
 if p_month<>date_trunc('month',p_month)::date or p_cutoff<v_start or p_cutoff>clock_timestamp() then raise exception 'Corte inválido.';end if;
 with measured as materialized(
 select c.*,c.created_at>=v_start and c.created_at<least(v_end,p_cutoff) in_month,
 c.status<>'RESUELTO' pending,
 c.status not in('RESUELTO','ESPERANDO_USUARIO') and
 ((c.first_response_at is null and c.first_response_due_at<p_cutoff) or c.resolution_due_at<p_cutoff) overdue,
 case when c.first_response_at is not null and c.first_response_at<=p_cutoff then
 support_private.work_minutes(c.created_at,c.first_response_at,c.sla_calendar)/60.0 end response_hours,
 case when c.status='RESUELTO' and c.resolved_at<=p_cutoff then
 case when c.resolved_at<=c.resolution_due_at then greatest(0,c.sla_resolution_minutes-support_private.work_minutes(c.resolved_at,c.resolution_due_at,c.sla_calendar))
 else c.sla_resolution_minutes+support_private.work_minutes(c.resolution_due_at,c.resolved_at,c.sla_calendar) end/60.0 end resolution_hours,
 coalesce(nullif(concat_ws(' ',u.first_name,u.last_name),''),c.assignee_email) owner_name
 from support_private.cases c left join public.users u on u.user_id=c.assignee_id
 where c.created_at<p_cutoff
 ),month_cases as(select * from measured where in_month),
 summary as(select count(*) total,count(*) filter(where not pending) resolved,count(*) filter(where pending) pending,
 count(*) filter(where overdue) overdue,count(response_hours) response_count,
 count(*) filter(where first_response_at is null) unanswered,
 round(avg(response_hours),2) average_response_hours,round(avg(resolution_hours),2) average_resolution_hours,
 count(resolution_hours) resolution_count,
 count(*) filter(where first_response_at<=first_response_due_at) response_on_time
 from month_cases),
 areas as(select area_id id,max(area_name) name,count(*) total,count(*) filter(where pending) pending from month_cases group by area_id),
 categories as(select category_id id,max(category_name) name,count(*) total,count(*) filter(where pending) pending from month_cases group by category_id),
 priorities as(select p.priority,count(c.id) total,count(c.id) filter(where c.pending) pending,count(c.response_hours) response_count,
 round(avg(c.response_hours),2) average_response_hours from unnest(array['ALTA','MEDIA','BAJA'])p(priority) left join month_cases c on c.priority=p.priority group by p.priority),
 owners as(select assignee_id id,max(owner_name) name,count(*) filter(where in_month) monthly,
 count(*) filter(where pending) pending,count(*) filter(where pending and priority='ALTA') high,
 count(*) filter(where overdue) overdue from measured where in_month or pending group by assignee_id),
 attention as(select number,subject,priority,status,owner_name,area_name,created_at,
 case when overdue then 'Plazo de atención vencido' when priority='ALTA' then 'Prioridad alta pendiente' else 'Sin primera respuesta' end reason
 from measured where pending and (overdue or priority='ALTA' or first_response_at is null))
 select jsonb_build_object('month',p_month,'cutoff',p_cutoff,'timezone','America/Costa_Rica',
 'summary',(select to_jsonb(s) from summary s),
 'backlog',jsonb_build_object('pending',(select count(*) from measured where pending),'overdue',(select count(*) from measured where overdue)),
 'areas',coalesce((select jsonb_agg(to_jsonb(a) order by total desc,name) from areas a),'[]'::jsonb),
 'categories',coalesce((select jsonb_agg(to_jsonb(a) order by total desc,name) from categories a),'[]'::jsonb),
 'priorities',coalesce((select jsonb_agg(to_jsonb(a) order by case priority when 'ALTA' then 1 when 'MEDIA' then 2 else 3 end) from priorities a),'[]'::jsonb),
 'owners',coalesce((select jsonb_agg(to_jsonb(a) order by pending desc,overdue desc,name) from owners a),'[]'::jsonb),
 'attention_count',(select count(*) from attention),
 'attention',coalesce((select jsonb_agg(to_jsonb(a)) from(select * from attention order by case reason when 'Plazo de atención vencido' then 1 else 2 end,created_at,number limit 100)a),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function support_private.quality_data(date,timestamptz) from public,anon,authenticated,service_role;

create function public.support_quality_action(p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=support_private.guard();v_month date;cfg support_private.quality_settings;j support_private.quality_jobs;v_email text;v_cutoff timestamptz;
begin
 if p_action='settings' then
 return jsonb_build_object('settings',(select to_jsonb(s) from support_private.quality_settings s),'history',coalesce((select jsonb_agg(to_jsonb(h)) from(select id,month,cutoff,recipient,status,created_at,sent_at,error from support_private.quality_jobs order by created_at desc limit 12)h),'[]'::jsonb));
 elsif p_action='save' then
 v_email:=trim(p_payload->>'recipient');
 if v_email is null or length(v_email)>254 or v_email!~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$' then raise exception 'Ingrese un correo válido.';end if;
 update support_private.quality_settings set recipient=v_email,enabled=coalesce((p_payload->>'enabled')::boolean,false),updated_at=clock_timestamp()
 where updated_at=(p_payload->>'updated_at')::timestamptz;
 if not found then raise exception using errcode='40001',message='La configuración cambió. Actualice antes de guardar.';end if;
 return jsonb_build_object('saved',true);
 elsif p_action in('preview','send') then
 if coalesce(p_payload->>'month','')!~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Seleccione un mes válido.';end if;
 v_month:=(p_payload->>'month'||'-01')::date;
 if v_month<>date_trunc('month',now() at time zone 'America/Costa_Rica')::date then raise exception 'El informe operativo corresponde al mes actual; los envíos anteriores conservan su corte original.';end if;
 v_cutoff:=clock_timestamp();
 if p_action='preview' then return support_private.quality_data(v_month,v_cutoff);end if;
 if coalesce(p_payload->>'request_id','')!~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'Solicitud inválida.';end if;
 select * into cfg from support_private.quality_settings;
 insert into support_private.quality_jobs(request_key,month,cutoff,recipient,snapshot)
 values('manual:'||(p_payload->>'request_id'),v_month,v_cutoff,cfg.recipient,support_private.quality_data(v_month,v_cutoff))
 on conflict(request_key) do nothing;
 select * into j from support_private.quality_jobs where request_key='manual:'||(p_payload->>'request_id');
 return jsonb_build_object('id',j.id,'status',j.status,'recipient',j.recipient);
 end if;
 raise exception 'Operación inválida.';
end $$;
revoke all on function public.support_quality_action(text,jsonb) from public,anon,service_role;
grant execute on function public.support_quality_action(text,jsonb) to authenticated;

create function public.support_quality_schedule() returns integer language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare local_now timestamp:=now() at time zone 'America/Costa_Rica';v_month date:=date_trunc('month',local_now)::date;
 due timestamptz;cfg support_private.quality_settings;n integer;
begin
 select * into cfg from support_private.quality_settings;
 due:=((v_month+interval '1 month'-interval '1 day')::date+time '20:00') at time zone 'America/Costa_Rica';
 if not cfg.enabled or now()<due then return 0;end if;
 insert into support_private.quality_jobs(request_key,month,cutoff,recipient,snapshot)
 values('monthly:'||v_month::text,v_month,clock_timestamp(),cfg.recipient,support_private.quality_data(v_month,clock_timestamp())) on conflict(request_key) do nothing;
 get diagnostics n=row_count;return n;
end $$;
create function public.support_quality_claim() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j support_private.quality_jobs;
begin
 update support_private.quality_jobs set status='INCIERTO',error='El proceso terminó sin confirmar la entrega. Revise el correo antes de reenviar.' where status='ENVIANDO' and lease_until<now();
 select * into j from support_private.quality_jobs where status='PENDIENTE' order by created_at for update skip locked limit 1;
 if not found then return null;end if;
 update support_private.quality_jobs set status='ENVIANDO',lease=gen_random_uuid(),lease_until=now()+interval '5 minutes' where id=j.id returning * into j;
 return to_jsonb(j);
end $$;
create function public.support_quality_finish(p_id uuid,p_lease uuid,p_status text,p_message text,p_error text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_status not in('ENVIADO','ERROR','INCIERTO') then raise exception 'Estado inválido.';end if;
 update support_private.quality_jobs set status=p_status,message_id=left(p_message,255),error=left(p_error,500),sent_at=case when p_status='ENVIADO' then now() end
 where id=p_id and lease=p_lease and status='ENVIANDO' and lease_until>now();return found;
end $$;
revoke all on function public.support_quality_schedule(),public.support_quality_claim(),public.support_quality_finish(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.support_quality_schedule(),public.support_quality_claim(),public.support_quality_finish(uuid,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';

set local lock_timeout='5s';
set local statement_timeout='90s';
create index if not exists support_message_time on support_private.messages(case_id,created_at,id);
create index if not exists support_assignment_time on support_private.case_events(case_id,created_at,id);
alter table support_private.quality_settings add column targets jsonb not null default '{"sla_green":90,"sla_yellow":80,"closure_green":100,"closure_yellow":80,"reopen_red":2,"overdue_red":3,"aging_red":2,"csat_green":null,"csat_yellow":null}';

create function support_private.quality_targets(p jsonb)returns jsonb language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare key text;v numeric;
begin
 if jsonb_typeof(p)is distinct from 'object'or(select count(*)from jsonb_object_keys(p))<>9 then raise exception 'Revise las metas del informe.';end if;
 foreach key in array array['sla_green','sla_yellow','closure_green','closure_yellow','reopen_red','overdue_red','aging_red','csat_green','csat_yellow']loop
  if not(p ? key)then raise exception 'Falta una meta del informe.';end if;
  if key in('csat_green','csat_yellow')and p->key='null'::jsonb then continue;end if;
  if jsonb_typeof(p->key)is distinct from 'number'then raise exception 'Las metas deben ser numéricas.';end if;
  v:=(p->>key)::numeric;
  if v<0 or v>1000 or(key not like 'closure_%'and v>100)or(key in('reopen_red','overdue_red','aging_red')and(v<2 or v<>trunc(v)))then raise exception 'Las metas están fuera del rango permitido.';end if;
 end loop;
 if(p->>'sla_yellow')::numeric>=(p->>'sla_green')::numeric or(p->>'closure_yellow')::numeric>=(p->>'closure_green')::numeric
 or((p->>'csat_green')is null)<>((p->>'csat_yellow')is null)
 or((p->>'csat_green')is not null and(p->>'csat_yellow')::numeric>=(p->>'csat_green')::numeric)then raise exception 'El umbral amarillo debe ser menor que la meta verde.';end if;
 return p;
end $$;

-- Reconstruct state, pauses and resolution cycles as of the requested cutoff.
-- Current status/owner are never substituted for a historical recorded state.
create function support_private.quality_cases_at(p_cut timestamptz)returns setof jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare c record;e record;first_event record;v_state text;v_cursor timestamptz;v_due timestamptz;v_closed timestamptz;v_first_closed timestamptz;
 v_pause timestamptz;v_net numeric;v_wait numeric;v_elapsed numeric;v_duration numeric;v_complete boolean;v_known boolean;v_reopens integer;v_ever boolean;v_had_wait boolean;
 v_last_breach timestamptz;v_cycle_breach timestamptz;v_owner text;v_owner_name text;v_response numeric;v_resolution numeric;v_resolution_ok boolean;v_source text;v_days integer;v_contacts integer;v_latest text;
begin
 for c in select cs.*,coalesce(cat.name,cs.category_name)category_label from support_private.cases cs left join support_private.catalog cat on cat.id=cs.category_id where cs.created_at<p_cut order by cs.id loop
  v_state:='NUEVO';v_cursor:=c.created_at;v_net:=0;v_wait:=0;v_elapsed:=0;v_reopens:=0;v_ever:=false;v_had_wait:=false;
  v_closed:=null;v_first_closed:=null;v_pause:=null;v_last_breach:=null;v_cycle_breach:=null;v_known:=true;v_source:='HISTORIAL';
  v_due:=support_private.work_add(c.created_at,c.sla_resolution_minutes,c.sla_calendar);
  select m.old_status,m.created_at into first_event from support_private.messages m where m.case_id=c.id and m.old_status<>m.new_status order by m.created_at,m.id limit 1;
  v_complete:=found and first_event.old_status='NUEVO';
  if found and first_event.old_status<>'NUEVO'then v_state:=case when first_event.created_at<p_cut then first_event.old_status else 'SIN_HISTORIAL'end;end if;
  if not found then
   v_complete:=c.status='NUEVO';
   if c.status='RESUELTO'and c.resolved_at<p_cut then v_state:='RESUELTO';v_closed:=c.resolved_at;v_ever:=true;
   elsif c.status='NUEVO'then v_state:='NUEVO';
   elsif c.updated_at<p_cut then v_state:=c.status;
   else v_state:='SIN_HISTORIAL';end if;
  end if;
  for e in select m.* from support_private.messages m where m.case_id=c.id and m.created_at<p_cut and m.old_status<>m.new_status order by m.created_at,m.id loop
   if e.created_at<v_cursor or e.old_status<>v_state then v_complete:=false;end if;
   v_duration:=support_private.work_minutes(v_cursor,greatest(v_cursor,e.created_at),c.sla_calendar);
   if v_state<>'RESUELTO'then
    v_elapsed:=v_elapsed+v_duration;
    if v_state='ESPERANDO_USUARIO'then v_wait:=v_wait+v_duration;
    else v_net:=v_net+v_duration;if e.created_at>v_due and v_cycle_breach is null then v_cycle_breach:=v_due;v_last_breach:=greatest(v_last_breach,v_due);end if;end if;
   end if;
   if v_state='ESPERANDO_USUARIO'and v_pause is not null then v_due:=support_private.work_add(v_due,support_private.work_minutes(v_pause,e.created_at,c.sla_calendar),c.sla_calendar);v_pause:=null;end if;
   if e.old_status='RESUELTO'and e.new_status<>'RESUELTO'then
    v_reopens:=v_reopens+1;v_net:=0;v_due:=support_private.work_add(e.created_at,c.sla_resolution_minutes,c.sla_calendar);v_closed:=null;v_cycle_breach:=null;
   end if;
   if e.new_status='RESUELTO'then v_closed:=e.created_at;v_first_closed:=coalesce(v_first_closed,e.created_at);v_ever:=true;end if;
   if e.new_status='ESPERANDO_USUARIO'then v_had_wait:=true;v_pause:=e.created_at;end if;
   v_state:=e.new_status;v_cursor:=e.created_at;
  end loop;
  select m.new_status into v_latest from support_private.messages m where m.case_id=c.id and m.old_status<>m.new_status order by m.created_at desc,m.id desc limit 1;
  if found and v_latest<>c.status then
   v_complete:=false;
   if c.updated_at<p_cut then v_state:=c.status;v_closed:=case when c.status='RESUELTO'and c.resolved_at<p_cut then c.resolved_at end;
   else v_state:='SIN_HISTORIAL';v_closed:=null;end if;
  end if;
  if not v_complete and c.updated_at<p_cut and c.resolution_due_at is not null then v_due:=c.resolution_due_at;end if;
  if v_state<>'RESUELTO'then
   v_duration:=support_private.work_minutes(v_cursor,p_cut,c.sla_calendar);v_elapsed:=v_elapsed+v_duration;
   if v_state='ESPERANDO_USUARIO'then v_wait:=v_wait+v_duration;
   else v_net:=v_net+v_duration;if p_cut>v_due and v_cycle_breach is null then v_last_breach:=greatest(v_last_breach,v_due);end if;end if;
  end if;
  v_known:=v_state<>'SIN_HISTORIAL';
  v_response:=case when c.first_response_at<p_cut then support_private.work_minutes(c.created_at,c.first_response_at,c.sla_calendar)/60.0 end;
  if c.first_response_due_at<p_cut and(c.first_response_at>c.first_response_due_at or(c.first_response_at is null or c.first_response_at>=p_cut)and(v_first_closed is null or v_first_closed>c.first_response_due_at))then v_last_breach:=greatest(v_last_breach,c.first_response_due_at);end if;
  v_resolution:=null;v_resolution_ok:=null;
  if v_state='RESUELTO'and v_complete then v_resolution:=v_net/60.0;v_resolution_ok:=v_closed<=v_due;
  elsif v_state='RESUELTO'and c.sla_cycle=1 and c.resolved_at<p_cut and c.resolution_due_at is not null then
   -- Conservative fallback for legacy rows lacking a full status timeline.
   v_resolution:=case when c.resolved_at<=c.resolution_due_at then greatest(0,c.sla_resolution_minutes-support_private.work_minutes(c.resolved_at,c.resolution_due_at,c.sla_calendar))/60.0
    else(c.sla_resolution_minutes+support_private.work_minutes(c.resolution_due_at,c.resolved_at,c.sla_calendar))/60.0 end;
   v_resolution_ok:=c.resolved_at<=c.resolution_due_at;v_source:='SLA_CONSERVADO';
  elsif not v_complete then v_source:='SIN_DATOS';end if;
  select coalesce((select ev.details->>'from'from support_private.case_events ev where ev.case_id=c.id and ev.kind='REASSIGN'and ev.created_at>=p_cut order by ev.created_at,ev.id limit 1),c.assignee_email)into v_owner;
  select coalesce(nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),v_owner)into v_owner_name from public.users u where lower(u.email)=lower(v_owner)order by u.user_id limit 1;
  select count(*)::integer into v_days from generate_series(((c.created_at at time zone(c.sla_calendar->>'timezone'))::date+1)::timestamp,(p_cut at time zone(c.sla_calendar->>'timezone'))::date::timestamp,interval '1 day')d where support_private.working_day(d::date,c.sla_calendar);
  select count(*)::integer into v_contacts from support_private.messages m where m.case_id=c.id and m.author_id<>c.requester_id and m.created_at<=v_first_closed;
  return next jsonb_build_object('id',c.id,'number',c.number,'subject',c.subject,'created_at',c.created_at,'status',v_state,'priority',c.priority,
   'area_id',c.area_id,'area_name',c.area_name,'category_id',c.category_id,'category_name',c.category_label,'requester_id',c.requester_id,'requester_name',c.requester_name,
   'owner_email',v_owner,'owner_name',coalesce(v_owner_name,v_owner),'pending',case when v_known then v_state<>'RESUELTO'end,
   'overdue',case when not v_known then null else v_state not in('RESUELTO','ESPERANDO_USUARIO')and((c.first_response_at is null or c.first_response_at>=p_cut)and c.first_response_due_at<p_cut or(v_complete or c.updated_at<p_cut)and p_cut>v_due)end,
   'response_hours',v_response,'response_on_time',case when v_response is not null then c.first_response_at<=c.first_response_due_at end,
   'resolution_hours',v_resolution,'resolution_on_time',v_resolution_ok,'response_sla_hours',c.sla_response_minutes/60.0,'resolution_sla_hours',c.sla_resolution_minutes/60.0,
   'wait_hours',case when v_complete then v_wait/60.0 end,'elapsed_hours',case when v_complete then v_elapsed/60.0 end,'age_days',v_days,
   'ever_resolved',case when v_complete then v_ever end,'reopened',case when v_complete then v_reopens>0 end,
   'first_contact',case when v_complete and v_state='RESUELTO'and v_contacts>0 then v_contacts=1 and not v_had_wait and v_reopens=0 end,
   'closed_at',case when v_state='RESUELTO'then v_closed end,'last_breach_at',case when v_complete then v_last_breach end,'history_complete',v_complete,'state_known',v_known,'timing_source',v_source);
 end loop;
end $$;

create function support_private.quality_measure(p_month date,p_cutoff timestamptz)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_start timestamptz:=p_month::timestamp at time zone 'America/Costa_Rica';v_end timestamptz:=(p_month+interval '1 month')::timestamp at time zone 'America/Costa_Rica';result jsonb;
begin
 with measured as materialized(
 select r.* from support_private.quality_cases_at(least(v_end,p_cutoff))j cross join lateral jsonb_to_record(j)as r(id bigint,number text,subject text,created_at timestamptz,status text,priority text,area_id bigint,area_name text,category_id bigint,category_name text,requester_id bigint,requester_name text,owner_email text,owner_name text,pending boolean,overdue boolean,response_hours numeric,response_on_time boolean,resolution_hours numeric,resolution_on_time boolean,response_sla_hours numeric,resolution_sla_hours numeric,wait_hours numeric,elapsed_hours numeric,age_days integer,ever_resolved boolean,reopened boolean,first_contact boolean,closed_at timestamptz,last_breach_at timestamptz,history_complete boolean,state_known boolean,timing_source text)
 ),month_cases as(select * from measured where created_at>=v_start),
 summary as(select count(*)total,count(*)filter(where pending=false)resolved,count(*)filter(where pending)pending,count(*)filter(where overdue)overdue,
 count(response_hours)response_count,count(*)filter(where response_hours is null)unanswered,count(*)filter(where response_on_time)response_on_time,
 round(avg(response_hours),2)average_response_hours,round(percentile_cont(0.5)within group(order by response_hours)::numeric,2)median_response_hours,
 count(resolution_hours)resolution_count,count(*)filter(where resolution_on_time)resolution_on_time,
 round(avg(resolution_hours),2)average_resolution_hours,round(percentile_cont(0.5)within group(order by resolution_hours)::numeric,2)median_resolution_hours,
 count(*)filter(where ever_resolved)ever_resolved_count,count(*)filter(where reopened)reopened_count,
 count(first_contact)first_contact_count,count(*)filter(where first_contact)first_contact_resolved,
 round(sum(wait_hours),2)wait_hours,round(sum(elapsed_hours),2)elapsed_hours,count(wait_hours)wait_count,
 round(100.0*sum(wait_hours)/nullif(sum(elapsed_hours),0),2)wait_percent,
 count(*)filter(where not history_complete)incomplete_history,count(*)filter(where not state_known)unknown_state,
 count(*)filter(where timing_source='SLA_CONSERVADO')legacy_timing_count from month_cases),
 priorities as(select p.priority,count(c.id)total,count(c.id)filter(where c.pending)pending,count(c.response_hours)response_count,
 round(avg(c.response_hours),2)average_response_hours,round(percentile_cont(0.5)within group(order by c.response_hours)::numeric,2)median_response_hours,
 count(c.resolution_hours)resolution_count,round(avg(c.resolution_hours),2)average_resolution_hours,round(percentile_cont(0.5)within group(order by c.resolution_hours)::numeric,2)median_resolution_hours,
 count(c.id)filter(where c.resolution_on_time)resolution_on_time,
 min(c.response_sla_hours)response_sla_min,max(c.response_sla_hours)response_sla_max,min(c.resolution_sla_hours)resolution_sla_min,max(c.resolution_sla_hours)resolution_sla_max
 from unnest(array['ALTA','MEDIA','BAJA'])p(priority)left join month_cases c on c.priority=p.priority group by p.priority),
 owners as(select owner_email,max(owner_name)name,count(*)filter(where created_at>=v_start)monthly,count(*)filter(where pending)pending,count(*)filter(where pending and priority='ALTA')high,count(*)filter(where overdue)overdue,
 count(*)filter(where created_at>=v_start and resolution_on_time)resolution_on_time,count(resolution_hours)filter(where created_at>=v_start)resolution_count from measured group by owner_email),
 attention as(select number,subject,priority,status,owner_name,area_name,created_at,case when overdue then 'Plazo de atención vencido'when priority='ALTA'then 'Prioridad alta pendiente'else 'Sin primera respuesta'end reason from measured where pending and(overdue or priority='ALTA'or response_hours is null)),
 flow as(select(select count(*)from support_private.quality_cases_at(v_start)j where(j->>'pending')::boolean)initial_pending,
 (select count(*)from support_private.messages m where m.created_at>=v_start and m.created_at<least(v_end,p_cutoff)and m.old_status<>'RESUELTO'and m.new_status='RESUELTO')resolution_events,
 (select count(*)from support_private.messages m where m.created_at>=v_start and m.created_at<least(v_end,p_cutoff)and m.old_status='RESUELTO'and m.new_status<>'RESUELTO')reopening_events,
 (select count(*)from measured where closed_at>=v_start)closed_cases)
 select jsonb_build_object('month',p_month,'cutoff',p_cutoff,'timezone','America/Costa_Rica','summary',(select to_jsonb(s)from summary s),
 'backlog',jsonb_build_object('pending',(select count(*)from measured where pending),'overdue',(select count(*)from measured where overdue),'older_than_ten',(select count(*)from measured where pending and age_days>10),'unknown_state',(select count(*)from measured where not state_known)),
 'flow',(select to_jsonb(f)||jsonb_build_object('created',(select total from summary),'final_pending',(select count(*)from measured where pending),'change',(select count(*)from measured where pending)-f.initial_pending,'reconciliation_difference',(select count(*)from measured where pending)-f.initial_pending-(select total from summary)-f.reopening_events+f.resolution_events)from flow f),
 'areas',coalesce((select jsonb_agg(to_jsonb(a)order by total desc,name)from(select area_id id,max(area_name)name,count(*)total,count(*)filter(where pending)pending from month_cases group by area_id)a),'[]'::jsonb),
 'categories',coalesce((select jsonb_agg(to_jsonb(a)order by total desc,name)from(select category_id id,max(category_name)name,count(*)total,count(*)filter(where pending)pending from month_cases group by category_id)a),'[]'::jsonb),
 'requesters',coalesce((select jsonb_agg(to_jsonb(a)order by total desc,name)from(select requester_id id,max(requester_name)name,count(*)total from month_cases group by requester_id)a),'[]'::jsonb),
 'priorities',coalesce((select jsonb_agg(to_jsonb(a)order by case priority when'ALTA'then 1 when'MEDIA'then 2 else 3 end)from priorities a),'[]'::jsonb),
 'owners',coalesce((select jsonb_agg(to_jsonb(a)order by pending desc,overdue desc,name)from owners a),'[]'::jsonb),
 'attention_count',(select count(*)from attention),'attention',coalesce((select jsonb_agg(to_jsonb(a))from(select *from attention order by(case when reason='Plazo de atención vencido'then 0 else 1 end),created_at,number limit 100)a),'[]'::jsonb),
 'aging',(select jsonb_agg(jsonb_build_object('label',label,'count',(select count(*)from measured where pending and age_days between lower_day and upper_day))order by ord)from(values(1,'0 a 2 días hábiles',0,2),(2,'3 a 5 días hábiles',3,5),(3,'6 a 10 días hábiles',6,10),(4,'Más de 10 días hábiles',11,1000000))b(ord,label,lower_day,upper_day)),
 'last_breach_at',(select max(last_breach_at)from measured),'last_breach_case',(select number from measured where last_breach_at is not null order by last_breach_at desc,id desc limit 1),
 'csat',support_private.csat_metrics((select array_agg(id)from month_cases),least(v_end,p_cutoff)))into result;
 return result;
end $$;

create or replace function support_private.quality_data(p_month date,p_cutoff timestamptz)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare current_report jsonb;previous_report jsonb;previous_month date:=(p_month-interval '1 month')::date;local_cut timestamp:=p_cutoff at time zone 'America/Costa_Rica';previous_cut timestamptz;last_day date;cut_day integer;
begin
 if p_month is null or p_cutoff is null or p_month<>date_trunc('month',p_month)::date or p_cutoff<(p_month::timestamp at time zone 'America/Costa_Rica')or p_cutoff>clock_timestamp()then raise exception 'Corte inválido.';end if;
 last_day:=(p_month-interval '1 day')::date;
 cut_day:=case when local_cut::date=(p_month+interval '1 month'-interval '1 day')::date then extract(day from last_day)::integer else least(extract(day from local_cut)::integer,extract(day from last_day)::integer)end;
 previous_cut:=(previous_month::timestamp+make_interval(days=>cut_day-1)+(local_cut-local_cut::date::timestamp))at time zone 'America/Costa_Rica';
 current_report:=support_private.quality_measure(p_month,p_cutoff);previous_report:=support_private.quality_measure(previous_month,previous_cut);
 return current_report||jsonb_build_object('schema_version',2,'comparison',previous_report,'comparison_rule','Mismo día y hora local; en último día del mes, último día del anterior.','targets',(select targets from support_private.quality_settings));
end $$;

-- Keep all existing authorization, idempotency and scheduling boundaries.
do $$declare definition text;marker text;begin
 definition:=pg_get_functiondef('public.support_quality_action(text,jsonb)'::regprocedure);
 marker:='enabled=coalesce((p_payload->>''enabled'')::boolean,false),updated_at=clock_timestamp()';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Quality settings save changed';end if;
 execute replace(definition,marker,'enabled=coalesce((p_payload->>''enabled'')::boolean,false),targets=case when p_payload ? ''targets''then support_private.quality_targets(p_payload->''targets'')else targets end,updated_at=clock_timestamp()');
end $$;
update support_private.catalog set name='Facturación Electrónica',updated_at=clock_timestamp()
where kind='category'and lower(trim(name))in('facturacion electronica','facturación electronica','facturacion electrónica');
revoke all on function support_private.quality_targets(jsonb),support_private.quality_cases_at(timestamptz),support_private.quality_measure(date,timestamptz)from public,anon,authenticated,service_role;
notify pgrst,'reload schema';

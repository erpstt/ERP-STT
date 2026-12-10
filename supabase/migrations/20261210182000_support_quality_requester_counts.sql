create or replace function support_private.quality_data(p_month date,p_cutoff timestamptz) returns jsonb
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
 requesters as(select requester_id id,max(requester_name) name,count(*) total,count(*) filter(where pending) pending,count(*) filter(where not pending) resolved from month_cases group by requester_id),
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
 'requesters',coalesce((select jsonb_agg(to_jsonb(a) order by total desc,name) from requesters a),'[]'::jsonb),
 'attention_count',(select count(*) from attention),
 'attention',coalesce((select jsonb_agg(to_jsonb(a)) from(select * from attention order by case reason when 'Plazo de atención vencido' then 1 else 2 end,created_at,number limit 100)a),'[]'::jsonb)) into result;
 return result;
end $$;
notify pgrst,'reload schema';

create index if not exists support_case_created on support_private.cases(created_at);
create function support_private.dashboard(p jsonb) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare uid bigint:=support_private.guard();tz text;date_from date;date_to date;chart_start date;chart_end date;grain text;result jsonb;
begin
 select calendar->>'timezone' into strict tz from support_private.settings;
 if p is null or jsonb_typeof(p)<>'object' then raise exception 'Los filtros no son válidos.';end if;
 if nullif(p->>'date_from','') is not null then
  if p->>'date_from' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'La fecha inicial no es válida.';end if;
  date_from:=(p->>'date_from')::date;
 end if;
 date_to:=coalesce(nullif(p->>'date_to','')::date,(now() at time zone tz)::date);
 if date_from>date_to then raise exception 'La fecha inicial debe ser anterior o igual a la final.';end if;
 if nullif(p->>'priority','') is not null and p->>'priority' not in('ALTA','MEDIA','BAJA') then raise exception 'Prioridad inválida.';end if;
 chart_end:=date_to;chart_start:=coalesce(date_from,(select min((created_at at time zone tz)::date) from support_private.cases),date_to-29);
 if chart_start>chart_end then chart_start:=chart_end-29;end if;
 if chart_end-chart_start<=45 then grain:='day';
 elsif chart_end-chart_start<=180 then grain:='week';chart_start:=date_trunc('week',chart_start::timestamp)::date;
 else grain:='month';chart_start:=greatest(date_trunc('month',chart_start::timestamp)::date,(date_trunc('month',chart_end::timestamp)-interval '23 months')::date);end if;
 with filtered as materialized(
  select cs.*,(cs.created_at at time zone tz)::date created_day,
   cs.status<>'RESUELTO' pending,
   cs.status not in('RESUELTO','ESPERANDO_USUARIO') and((cs.first_response_at is null and cs.first_response_due_at<now()) or cs.resolution_due_at<now()) overdue,
   case when cs.first_response_at is not null then support_private.work_minutes(cs.created_at,cs.first_response_at,cs.sla_calendar)/60 end response_hours,
   case when cs.status='RESUELTO' and cs.resolved_at is not null then
    case when cs.resolved_at<=cs.resolution_due_at then greatest(0,cs.sla_resolution_minutes-support_private.work_minutes(cs.resolved_at,cs.resolution_due_at,cs.sla_calendar))
    else cs.sla_resolution_minutes+support_private.work_minutes(cs.resolution_due_at,cs.resolved_at,cs.sla_calendar) end/60 end resolution_hours
  from support_private.cases cs
  where(date_from is null or cs.created_at>=(date_from::timestamp at time zone tz)) and cs.created_at<((date_to+1)::timestamp at time zone tz)
   and(nullif(p->>'subsidiary_id','') is null or cs.subsidiary_id=(p->>'subsidiary_id')::bigint)
   and(nullif(p->>'area_id','') is null or cs.area_id=(p->>'area_id')::bigint)
   and(nullif(p->>'category_id','') is null or cs.category_id=(p->>'category_id')::bigint)
   and(nullif(p->>'assignee_id','') is null or cs.assignee_id=(p->>'assignee_id')::bigint)
   and(nullif(p->>'priority','') is null or cs.priority=p->>'priority')
 ),summary as(
  select count(*) total,count(*) filter(where status='RESUELTO') resolved,count(*) filter(where pending) pending,
   count(*) filter(where status='NUEVO') new,count(*) filter(where status='EN_PROCESO') in_progress,count(*) filter(where status='ESPERANDO_USUARIO') waiting,
   count(*) filter(where overdue) overdue,count(*) filter(where pending and priority='ALTA') high_priority,
   count(*) filter(where first_response_at is not null) response_count,
   count(*) filter(where first_response_at<=first_response_due_at) response_on_time,
   count(*) filter(where status='RESUELTO' and resolved_at is not null) resolution_count,
   count(*) filter(where status='RESUELTO' and resolved_at<=resolution_due_at) resolution_on_time,
   round(avg(response_hours),2) average_response_hours,round(avg(resolution_hours),2) average_resolution_hours
  from filtered
 ),states as(select s.code,coalesce(count(f.id),0) total from unnest(array['NUEVO','EN_PROCESO','ESPERANDO_USUARIO','RESUELTO']) with ordinality s(code,ord) left join filtered f on f.status=s.code group by s.code,s.ord order by s.ord),
 areas as(select f.area_id id,coalesce(max(cat.name),max(f.area_name)) name,count(*) total,count(*) filter(where pending) pending,count(*) filter(where overdue) overdue from filtered f left join support_private.catalog cat on cat.id=f.area_id group by f.area_id),
 categories as(select f.category_id id,coalesce(max(cat.name),max(f.category_name)) name,count(*) total,count(*) filter(where pending) pending,count(*) filter(where overdue) overdue from filtered f left join support_private.catalog cat on cat.id=f.category_id group by f.category_id),
 priorities as(select pr.code,count(f.id) total,count(f.id) filter(where f.pending) pending,count(f.id) filter(where not f.pending) resolved from unnest(array['ALTA','MEDIA','BAJA']) with ordinality pr(code,ord) left join filtered f on f.priority=pr.code group by pr.code,pr.ord order by pr.ord),
 owners as(select f.assignee_id id,coalesce(nullif(max(concat_ws(' ',u.first_name,u.last_name)),''),max(f.assignee_email)) name,max(f.assignee_email) email,count(*) total,count(*) filter(where pending) pending,count(*) filter(where overdue) overdue,count(*) filter(where not pending) resolved from filtered f left join public.users u on u.user_id=f.assignee_id group by f.assignee_id),
 aging as(select b.id,b.label,count(f.id) total from(values(0,'Menos de 1 día',0,1),(1,'1 a 3 días',1,4),(2,'4 a 7 días',4,8),(3,'8 a 14 días',8,15),(4,'15 días o más',15,1000000)) b(id,label,lower_day,upper_day)
  left join filtered f on f.pending and extract(epoch from(now()-f.created_at))/86400>=b.lower_day and extract(epoch from(now()-f.created_at))/86400<b.upper_day group by b.id,b.label order by b.id),
 series as(select d::date bucket,count(f.id) total from generate_series(date_trunc(grain,chart_start::timestamp),date_trunc(grain,chart_end::timestamp),case grain when'day'then interval '1 day'when'week'then interval '1 week'else interval '1 month'end)d
  left join filtered f on date_trunc(grain,f.created_day::timestamp)=d group by d order by d),
 attention as(select id,number,subject,subsidiary_name,assignee_email,priority,status,created_at,overdue from filtered where pending order by overdue desc,(priority='ALTA') desc,created_at,id limit 8)
 select jsonb_build_object(
  'summary',(select to_jsonb(s)||jsonb_build_object('resolution_rate',round(100.0*s.resolved/nullif(s.total,0),1),'response_compliance',round(100.0*s.response_on_time/nullif(s.response_count,0),1),'resolution_compliance',round(100.0*s.resolution_on_time/nullif(s.resolution_count,0),1)) from summary s),
  'states',coalesce((select jsonb_agg(to_jsonb(s)) from states s),'[]'::jsonb),
  'areas',coalesce((select jsonb_agg(to_jsonb(a) order by a.total desc,a.name) from areas a),'[]'::jsonb),
  'categories',coalesce((select jsonb_agg(to_jsonb(c) order by c.total desc,c.name) from categories c),'[]'::jsonb),
  'priorities',coalesce((select jsonb_agg(to_jsonb(pr)) from priorities pr),'[]'::jsonb),
  'assignees',coalesce((select jsonb_agg(to_jsonb(o) order by o.pending desc,o.overdue desc,o.name) from owners o),'[]'::jsonb),
  'aging',coalesce((select jsonb_agg(to_jsonb(a)) from aging a),'[]'::jsonb),
  'series',coalesce((select jsonb_agg(to_jsonb(s)) from series s),'[]'::jsonb),
  'attention',coalesce((select jsonb_agg(to_jsonb(a) order by a.overdue desc,(a.priority='ALTA') desc,a.created_at,a.id) from attention a),'[]'::jsonb),
  'meta',jsonb_build_object('as_of',now(),'timezone',tz,'date_from',date_from,'date_to',date_to,'chart_from',chart_start,'chart_to',chart_end,'grain',grain),
  'options',jsonb_build_object(
   'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'active',s.is_active) order by s.name) from public.subsidiaries s where exists(select 1 from support_private.cases cs where cs.subsidiary_id=s.subsidiary_id) or exists(select 1 from public.user_subsidiaries us where us.subsidiary_id=s.subsidiary_id and us.user_id=uid)),'[]'::jsonb),
   'areas',(select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active) order by c.name) from support_private.catalog c where c.kind='area'),
   'categories',(select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active) order by c.name) from support_private.catalog c where c.kind='category'),
   'assignees',coalesce((select jsonb_agg(jsonb_build_object('id',u.user_id,'name',concat_ws(' ',u.first_name,u.last_name),'active',u.is_active) order by u.first_name,u.last_name) from public.users u where support_private.eligible_assignee(u.user_id) or exists(select 1 from support_private.cases cs where cs.assignee_id=u.user_id)),'[]'::jsonb)
  )
 ) into result;
 return result;
end $$;
revoke all on function support_private.dashboard(jsonb) from public,anon,authenticated,service_role;
grant execute on function support_private.dashboard(jsonb) to authenticated;
create function public.support_dashboard(p_payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path=pg_catalog,public,pg_temp as $$select support_private.dashboard(p_payload)$$;
revoke all on function public.support_dashboard(jsonb) from public,anon,service_role;
grant execute on function public.support_dashboard(jsonb) to authenticated;
notify pgrst,'reload schema';

set local lock_timeout='5s';
create schema professional_services_private;
revoke all on schema professional_services_private from public,anon,authenticated,service_role;

create function professional_services_private.movements(p_sids bigint[],p_from date,p_to date)
returns table(source_key text,posting_date date,subsidiary_id bigint,account_id bigint,department_id bigint,location_id bigint,cost_center_id bigint,journal_id bigint,transaction_id bigint,debit numeric,credit numeric,dimensions_verified boolean)
language sql stable set search_path=pg_catalog,public,pg_temp as $$
with recursive groups as(
 select group_id from public.account_group where group_code='613'
 union select g.group_id from public.account_group g join groups p on g.parent_id=p.group_id
),scope as materialized(
 select g.* from public.gl_impact g join public.chart_accounts a using(account_id)
 join public.accounting_books b on b.accounting_book_id=g.accounting_book_id and b.subsidiary_id=g.subsidiary_id and b.is_primary and b.is_active
 where g.subsidiary_id=any(p_sids) and g.posting_date between p_from and p_to and a.account_group_id in(select group_id from groups)
),identities as(
 select j.transaction_id,min(j.journal_id)journal_id from public.journal j
 where j.transaction_id in(select transaction_id from scope) group by j.transaction_id having count(*)=1
),expected as materialized(
 select j.journal_id,j.transaction_id,j.subsidiary_id,j.journal_date,l.journal_line_id,l.account_id,l.department_id,coalesce(l.location_id,j.location_id)location_id,l.cost_center_id,
 round(l.debit*j.exchange_rate,6)debit,round(l.credit*j.exchange_rate,6)credit
 from identities i join public.journal j using(journal_id)join public.journal_line l using(journal_id)
 where j.exchange_rate>0 and j.exchange_rate::text not in('NaN','Infinity','-Infinity') and j.journal_date between p_from and p_to
),signatures as(
 select e.journal_id,e.transaction_id,e.subsidiary_id,e.account_id,
 jsonb_agg(jsonb_build_array(e.journal_date,e.debit,e.credit)order by e.journal_date,e.debit,e.credit)signature
 from expected e group by e.journal_id,e.transaction_id,e.subsidiary_id,e.account_id
),actual as(
 select g.transaction_id,g.subsidiary_id,g.account_id,
 jsonb_agg(jsonb_build_array(g.posting_date,g.debit_amount,g.credit_amount)order by g.posting_date,g.debit_amount,g.credit_amount)signature
 from scope g group by g.transaction_id,g.subsidiary_id,g.account_id
),proved as materialized(
 select e.journal_id,e.transaction_id,e.subsidiary_id,e.account_id from signatures e join actual a using(transaction_id,subsidiary_id,account_id)where e.signature=a.signature
)
select 'JL:'||e.journal_line_id,e.journal_date,e.subsidiary_id,e.account_id,e.department_id,e.location_id,e.cost_center_id,e.journal_id,e.transaction_id,e.debit,e.credit,true
from proved p join expected e using(journal_id,transaction_id,subsidiary_id,account_id)
union all
select 'GL:'||g.gl_impact_id,g.posting_date,g.subsidiary_id,g.account_id,null::bigint,null::bigint,null::bigint,i.journal_id,g.transaction_id,g.debit_amount,g.credit_amount,false
from scope g left join identities i using(transaction_id)
where not exists(select 1 from proved p where p.transaction_id=g.transaction_id and p.subsidiary_id=g.subsidiary_id and p.account_id=g.account_id)
$$;
revoke all on function professional_services_private.movements(bigint[],date,date)from public,anon,authenticated,service_role;

create function public.professional_services_options()returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform report_template_private.enter('reports:accounting-reports','view');
 perform public.security_assert_role_access('reports:professional-services','view');
 return(with recursive groups as(select group_id from public.account_group where group_code='613' union select g.group_id from public.account_group g join groups p on g.parent_id=p.group_id),
 allowed as(select subsidiary_id from public.user_subsidiaries where user_id=public.app_user_id())
 select jsonb_build_object('activeSubsidiaryId',public.active_subsidiary_id(),
 'subsidiaries',coalesce((select jsonb_agg(jsonb_build_object('id',s.subsidiary_id,'name',s.name,'currencyCode',c.currency_code)order by s.name)from public.subsidiaries s join allowed a using(subsidiary_id)join public.currencies c using(currency_id)),'[]'),
 'departments',coalesce((select jsonb_agg(jsonb_build_object('id',d.department_id,'name',d.name,'subsidiaryId',s.subsidiary_id)order by d.name)from public.departments d join public.department_subsidiaries s using(department_id)join allowed a using(subsidiary_id)),'[]'),
 'locations',coalesce((select jsonb_agg(jsonb_build_object('id',d.location_id,'name',d.name,'subsidiaryId',s.subsidiary_id)order by d.name)from public.locations d join public.location_subsidiaries s using(location_id)join allowed a using(subsidiary_id)),'[]'),
 'costCenters',coalesce((select jsonb_agg(jsonb_build_object('id',d.cost_center_id,'name',coalesce(d.code||' · ','')||d.name,'subsidiaryId',d.subsidiary_id)order by d.code,d.name)from public.cost_centers d join allowed a using(subsidiary_id)),'[]'),
 'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.account_id,'name',a.account_number||' · '||a.account_name)order by a.account_number)from public.chart_accounts a where a.account_group_id in(select group_id from groups) and(exists(select 1 from public.account_subsidiaries s join allowed using(subsidiary_id)where s.account_id=a.account_id)or exists(select 1 from public.gl_impact g join allowed using(subsidiary_id)where g.account_id=a.account_id))),'[]')));
end $$;

create function public.run_professional_services_report(p_filters jsonb)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sids bigint[];uid bigint;dfrom date;dto date;kind text;view text;currency text;local_code text;dep bigint;loc bigint;cost bigint;acct bigint;result jsonb;
begin
 perform report_template_private.enter('reports:accounting-reports','view');
 perform public.security_assert_role_access('reports:professional-services','view');uid:=public.app_user_id();
 if jsonb_typeof(p_filters)is distinct from'object'or exists(select 1 from jsonb_object_keys(p_filters)k where k not in('subsidiaryIds','dateFrom','dateTo','type','columnView','presentationCurrency','departmentId','locationId','costCenterId','accountId'))then raise exception using errcode='22023',message='Filtros inválidos.';end if;
 if jsonb_typeof(p_filters->'subsidiaryIds')is distinct from'array'or jsonb_array_length(p_filters->'subsidiaryIds')not between 1 and 100 then raise exception using errcode='22023',message='Seleccione las subsidiarias.';end if;
 select array_agg(distinct value::bigint)into sids from jsonb_array_elements_text(p_filters->'subsidiaryIds');
 if exists(select 1 from unnest(sids)s where s is null or not exists(select 1 from public.user_subsidiaries u where u.user_id=uid and u.subsidiary_id=s))then raise exception using errcode='42501',message='Subsidiaria no autorizada.';end if;
 if coalesce(p_filters->>'dateFrom','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'or coalesce(p_filters->>'dateTo','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'then raise exception using errcode='22023',message='Seleccione un rango de fechas válido.';end if;
 dfrom:=(p_filters->>'dateFrom')::date;dto:=(p_filters->>'dateTo')::date;
 if dfrom>dto then raise exception using errcode='22023',message='La fecha inicial no puede superar la final.';end if;
 kind:=coalesce(p_filters->>'type','ALL');view:=coalesce(p_filters->>'columnView','TOTAL');currency:=coalesce(p_filters->>'presentationCurrency','LOCAL');
 if kind not in('ALL','INTERNO','EXTERNO','OTROS')or view not in('TOTAL','DEPARTMENT','LOCATION','SUBSIDIARY','COST_CENTER','MONTH')or currency not in('LOCAL','USD')then raise exception using errcode='22023',message='Revise el tipo, las columnas y la moneda.';end if;
 dep:=(p_filters->>'departmentId')::bigint;loc:=(p_filters->>'locationId')::bigint;cost:=(p_filters->>'costCenterId')::bigint;acct:=(p_filters->>'accountId')::bigint;
 if exists(select 1 from unnest(sids)s where(select count(*)from public.accounting_books b where b.subsidiary_id=s and b.is_primary and b.is_active)<>1)then raise exception 'Cada subsidiaria debe tener un único libro principal activo.';end if;
 select min(c.currency_code)into local_code from public.subsidiaries s join public.currencies c using(currency_id)where s.subsidiary_id=any(sids);
 if currency='LOCAL'and(select count(distinct s.currency_id)from public.subsidiaries s where s.subsidiary_id=any(sids))<>1 then raise exception using errcode='22023',message='Las subsidiarias tienen monedas locales distintas. Seleccione USD o consulte una moneda local a la vez.';end if;
 with recursive movements as materialized(select * from professional_services_private.movements(sids,dfrom,dto)),
 ancestry as(
 select j.journal_id root,j.journal_id,j.transaction_id,j.journal_type,j.reversed_from_journal_id,array[j.journal_id]path,0 depth from public.journal j where j.journal_id in(select journal_id from movements)
 union all select a.root,j.journal_id,j.transaction_id,j.journal_type,j.reversed_from_journal_id,a.path||j.journal_id,a.depth+1 from ancestry a join public.journal j on j.journal_id=a.reversed_from_journal_id where not j.journal_id=any(a.path)and a.depth<20
 ),origins as(select distinct on(a.root)a.root,tt.abbreviation,tt.module_category,a.journal_type from ancestry a left join public."transaction"t on t.transaction_id=a.transaction_id left join public.transaction_types tt using(transaction_type_id)order by a.root,a.depth desc),
 labeled as(
 select m.*,a.account_number,a.account_name,s.name subsidiary_name,cc.currency_code local_currency,
 coalesce(d.name,'Sin departamento / no verificable')department_name,coalesce(l.name,'Sin ubicación / no verificable')location_name,coalesce(c.code||' · '||c.name,c.name,'Sin centro de costos / no verificable')cost_center_name,
 j.journal_number,coalesce(t.tran_number,j.journal_number,m.source_key)document_number,coalesce(j.journal_type,'Sin tipo registrado')transaction_type,coalesce(j.memo,'')memo,
 case when coalesce(o.abbreviation,tt.abbreviation)in('FAC_PRO','NC_PRO','ND_PRO')or o.journal_type in('Factura de proveedor','Nota de crédito proveedor','Nota de débito proveedor')then 'EXTERNO'
 when coalesce(o.module_category,tt.module_category)='Contabilidad'and coalesce(o.abbreviation,tt.abbreviation)not in('SOL_PAG')then'INTERNO'else'OTROS'end type,
 coalesce(sp.company_name,'')supplier_name
 from movements m join public.chart_accounts a using(account_id)join public.subsidiaries s using(subsidiary_id)join public.currencies cc on cc.currency_id=s.currency_id
 left join public.journal j using(journal_id)left join origins o on o.root=j.journal_id
 left join public."transaction"t on t.transaction_id=m.transaction_id and t.subsidiary_id=m.subsidiary_id
 left join public.transaction_types tt on tt.transaction_type_id=t.transaction_type_id
 left join public.suppliers sp on sp.supplier_id=t.supplier_id
 left join public.departments d on d.department_id=m.department_id left join public.locations l on l.location_id=m.location_id left join public.cost_centers c on c.cost_center_id=m.cost_center_id
 ),selected as materialized(select *from labeled m where(kind='ALL'or m.type=kind)and(dep is null or m.department_id=dep)and(loc is null or m.location_id=loc)and(cost is null or m.cost_center_id=cost)and(acct is null or m.account_id=acct)),
 rates as materialized(select x.*,case when currency='USD'then report_delivery_private.financial_statement_rate(x.sid,x.period,'Gasto')else jsonb_build_object('rate',1,'period',x.period,'sourceSubsidiaryId',x.sid,'sourceCurrencyCode',local_code,'targetCurrencyCode',local_code,'rateType','IDENTIDAD')end info from(select distinct m.subsidiary_id sid,to_char(m.posting_date,'YYYY-MM')period from selected m)x),
 converted as materialized(
 select m.*,r.info rate_info,(m.debit-m.credit)*(r.info->>'rate')::numeric amount,
 m.debit*(r.info->>'rate')::numeric presented_debit,m.credit*(r.info->>'rate')::numeric presented_credit,
 case view when'DEPARTMENT'then coalesce(m.department_id::text,'UNASSIGNED')when'LOCATION'then coalesce(m.location_id::text,'UNASSIGNED')when'SUBSIDIARY'then m.subsidiary_id::text when'COST_CENTER'then coalesce(m.cost_center_id::text,'UNASSIGNED')when'MONTH'then to_char(m.posting_date,'YYYY-MM')else'TOTAL'end dimension_id,
 case view when'DEPARTMENT'then m.department_name when'LOCATION'then m.location_name when'SUBSIDIARY'then m.subsidiary_name when'COST_CENTER'then m.cost_center_name when'MONTH'then to_char(m.posting_date,'YYYY-MM')else'Total'end dimension_name
 from selected m join rates r on r.sid=m.subsidiary_id and r.period=to_char(m.posting_date,'YYYY-MM')
 ),matrix as(select account_id,account_number,account_name,type,dimension_id,max(dimension_name)dimension_name,sum(amount)amount from converted group by account_id,account_number,account_name,type,dimension_id)
 select jsonb_build_object('filters',p_filters,'currencyCode',case when currency='USD'then'USD'else local_code end,'presentationCurrency',currency,
 'columns',coalesce((select jsonb_agg(to_jsonb(x)order by x.name)from(select dimension_id id,max(dimension_name)name from converted group by dimension_id)x),'[]'),
 'matrix',coalesce((select jsonb_agg(to_jsonb(x)order by account_number,type,dimension_id)from matrix x),'[]'),
 'details',coalesce((select jsonb_agg(to_jsonb(x)order by posting_date,journal_number,source_key)from(select *from converted order by posting_date,journal_number,source_key limit 20001)x),'[]'),
 'summary',(select jsonb_build_object('net',coalesce(sum(amount),0),'internal',coalesce(sum(amount)filter(where type='INTERNO'),0),'external',coalesce(sum(amount)filter(where type='EXTERNO'),0),'other',coalesce(sum(amount)filter(where type='OTROS'),0),'debit',coalesce(sum(presented_debit),0),'credit',coalesce(sum(presented_credit),0),'lines',count(*),'documents',count(distinct coalesce(journal_id::text,source_key)),'unverifiedLines',count(*)filter(where not dimensions_verified))from converted),
 'unverifiedExcluded',case when dep is not null or loc is not null or cost is not null then(select count(*)from labeled m where not dimensions_verified and(kind='ALL'or m.type=kind)and(acct is null or m.account_id=acct))else 0 end,
 'rates',coalesce((select jsonb_agg(info order by sid,period)from rates),'[]'))into result;
 if(result#>>'{summary,lines}')::integer>20000 then raise exception using errcode='22023',message='Hay más de 20 000 líneas. Reduzca el rango de fechas o seleccione una subsidiaria para generar y exportar el informe completo.';end if;
 return result;
end $$;
revoke all on function public.professional_services_options(),public.run_professional_services_report(jsonb)from public,anon,service_role;
grant execute on function public.professional_services_options(),public.run_professional_services_report(jsonb)to authenticated;
-- The role matrix catalog exposes the new permission; no existing role grants
-- are copied or changed. Administrators retain their existing access policy.
notify pgrst,'reload schema';

set local lock_timeout='5s';set local statement_timeout='60s';
create table pending_cost_private.opening_items(
 id bigint generated always as identity primary key,
 run_id bigint not null references public.opening_balance_runs(id)on delete cascade,
 subsidiary_id bigint not null references public.subsidiaries,
 reference text not null check(length(reference)between 1 and 100),
 origin_date date not null,period_type text not null check(period_type in('ACTUAL','ANTERIOR')),
 currency_id bigint not null references public.currencies,historical_rate numeric not null check(historical_rate>0),
 party text,note text,initial_local numeric(24,6)not null check(initial_local>0),initial_original numeric(24,6)not null check(initial_original>0),
 lines jsonb not null check(jsonb_typeof(lines)='array'),raw_payload jsonb not null,fingerprint text not null,
 is_active boolean not null default false,created_at timestamptz not null default now(),
 unique(run_id,reference)
);
alter table pending_cost_private.opening_items enable row level security;
revoke all on pending_cost_private.opening_items from public,anon,authenticated,service_role;
create unique index opening_cost_reference_active on pending_cost_private.opening_items(subsidiary_id,reference)where is_active;
alter table pending_cost_private.reversals alter column source_journal_id drop not null;
alter table pending_cost_private.reversals add column source_opening_id bigint references pending_cost_private.opening_items(id);
alter table pending_cost_private.reversals add constraint pending_cost_exact_source check(num_nonnulls(source_journal_id,source_opening_id)=1);
alter table pending_cost_private.reversals add column source_key bigint generated always as(coalesce(source_journal_id,-source_opening_id))stored;
create index on pending_cost_private.reversals(source_opening_id,reversal_date);

create function pending_cost_private.protect_opening()returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if exists(select 1 from pending_cost_private.reversals where source_opening_id=old.id)or old.is_active and(
  tg_op='DELETE' or(to_jsonb(new)-'is_active')is distinct from(to_jsonb(old)-'is_active')or
  not new.is_active and exists(select 1 from public.opening_balance_runs where id=old.run_id and status<>'REVERSED'))then
  raise exception using errcode='55000',message='El costo inicial ya está activo y conserva su historial.';
 end if;return coalesce(new,old);end$$;
create trigger protect_opening_cost before update or delete on pending_cost_private.opening_items for each row execute function pending_cost_private.protect_opening();

create function pending_cost_private.resolve_opening(p jsonb,r public.opening_balance_runs)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare line jsonb;out_lines jsonb:='[]';a bigint;cid bigint;matches integer;rate numeric;ld numeric;lc numeric;fd numeric;fc numeric;total_l numeric:=0;credit_l numeric:=0;total_f numeric:=0;credit_f numeric:=0;
 ref text:=btrim(p->>'reference');origin date;pt text:=p->>'periodType';dept bigint;cc bigint;cls bigint;cd bigint;ccl bigint;loc bigint;cred bigint;rel bigint;n integer:=0;
begin
 if ref is null or length(ref)not between 1 and 100 then raise exception 'Indique una referencia de hasta 100 caracteres.';end if;
 origin:=(p->>'originDate')::date;rate:=(p->>'exchangeRate')::numeric;
 if origin is null or origin>r.opening_date or pt not in('ACTUAL','ANTERIOR')or pt is null or not asset_posting_private.finite(rate)or rate<=0 then raise exception 'Revise fecha, período y tasa histórica.';end if;
 if nullif(p->>'serviceMonth','')is not null and(p->>'serviceMonth'!~'^[0-9]{4}-(0[1-9]|1[0-2])$'or p->>'serviceMonth'>to_char(r.opening_date,'YYYY-MM'))then raise exception 'Mes de servicio inválido o posterior a la apertura.';end if;
 select count(*),min(currency_id)into matches,cid from public.currencies where currency_code=p->>'currency';
 if matches<>1 or not exists(select 1 from public.subsidiaries s where s.subsidiary_id=r.subsidiary_id and(s.currency_id=cid or exists(select 1 from public.subsidiary_currencies sc where sc.subsidiary_id=s.subsidiary_id and sc.currency_id=cid)))then raise exception 'Moneda no habilitada para la subsidiaria.';end if;
 if exists(select 1 from public.subsidiaries where subsidiary_id=r.subsidiary_id and currency_id=cid)and rate<>1 then raise exception 'La moneda local requiere tasa 1.';end if;
 if jsonb_typeof(p->'lines')is distinct from 'array'or jsonb_array_length(p->'lines')not between 2 and 2000 then raise exception 'Incluya al menos dos líneas por referencia.';end if;
 for line in select value from jsonb_array_elements(p->'lines')loop
  n:=n+1;
  select count(*),min(c.account_id)into matches,a from public.chart_accounts c join public.account_subsidiaries s using(account_id)
   where c.account_number=line->>'account'and s.subsidiary_id=r.subsidiary_id and s.is_active and coalesce(c.accepts_entries,true)and not coalesce(c.is_inactive,false)and not coalesce(c.is_summary,false);
  if matches<>1 or coalesce(line->>'account','')!~'^(513011|513012|513013|224)'then raise exception 'Línea %: cuenta no permitida, ambigua o no habilitada.',coalesce(line->>'sourceRow',n::text);end if;
  ld:=coalesce((line->>'debit')::numeric,0);lc:=coalesce((line->>'credit')::numeric,0);fd:=coalesce((line->>'debitFx')::numeric,0);fc:=coalesce((line->>'creditFx')::numeric,0);
  if not(asset_posting_private.finite(ld)and asset_posting_private.finite(lc)and asset_posting_private.finite(fd)and asset_posting_private.finite(fc))or least(ld,lc,fd,fc)<0
   or (line->>'account'~'^224'and not(lc>0 and fc>0 and ld=0 and fd=0))or(line->>'account'!~'^224'and not(ld>0 and fd>0 and lc=0 and fc=0))
   or greatest(abs(ld-round(fd*rate,6)),abs(lc-round(fc*rate,6)))>.000001
   or ld<>round(ld,6)or lc<>round(lc,6)or fd<>round(fd,6)or fc<>round(fc,6)then raise exception 'Línea %: revise débitos de costo, créditos 224, importes y tasa histórica.',coalesce(line->>'sourceRow',n::text);end if;
  dept:=public.opening_balance_dimension_id('department',line->>'department',r.subsidiary_id);cc:=public.opening_balance_dimension_id('costCenter',line->>'costCenter',r.subsidiary_id);cls:=public.opening_balance_dimension_id('class',line->>'className',r.subsidiary_id);
  loc:=public.opening_balance_dimension_id('location',line->>'location',r.subsidiary_id);cred:=public.opening_balance_dimension_id('financialCreditor',line->>'financialCreditor',r.subsidiary_id);rel:=public.opening_balance_dimension_id('relatedCompany',line->>'relatedCompany',r.subsidiary_id);
  if cc is not null then
   select case when c.cost_center_type='INTERNO'then c.department_id else cu.department_id end,c.class_id into cd,ccl from public.cost_centers c left join public.customers cu using(customer_id)where c.cost_center_id=cc;
   if dept is not null and cd is not null and dept<>cd or cls is not null and ccl is not null and cls<>ccl then raise exception 'Línea %: departamento o clase no corresponde al centro de costos.',n;end if;dept:=coalesce(dept,cd);cls:=coalesce(cls,ccl);
  end if;
  out_lines:=out_lines||jsonb_build_array(jsonb_build_object('journal_line_id',n,'account_id',a,'account_number',line->>'account','debit',fd,'credit',fc,'debit_fx',fd,'credit_fx',fc,'local_debit',ld,'local_credit',lc,
   'department_id',dept,'cost_center_id',cc,'class_id',cls,'location_id',loc,'financial_creditor_id',cred,'related_company_id',rel,'note',line->>'note','service_month',p->>'serviceMonth','original_currency_id',cid,'historical_exchange_rate',rate));
  total_l:=total_l+ld;credit_l:=credit_l+lc;total_f:=total_f+fd;credit_f:=credit_f+fc;
 end loop;
 if total_l<>credit_l or total_f<>credit_f or total_f<=0 then raise exception 'El costo no está equilibrado en ambas monedas.';end if;
 return jsonb_build_object('reference',ref,'originDate',origin,'periodType',pt,'currencyId',cid,'rate',rate,'party',left(coalesce(p->>'party',''),500),'note',p->>'note','initialLocal',total_l,'initialOriginal',total_f,'lines',out_lines);
end$$;

create function pending_cost_private.stage_opening(rid bigint,items jsonb)returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare r public.opening_balance_runs;p jsonb;resolved jsonb;fp text;existing pending_cost_private.opening_items;
begin
 r:=opening_balance_private.run(rid,'create',true);
 if jsonb_typeof(items)is distinct from 'array'or jsonb_array_length(items)>25000 then raise exception using errcode='22023',message='Auxiliar de Costos Pendientes: archivo demasiado grande o inválido.';end if;
 if(select count(*)<>count(distinct x->>'reference')from jsonb_array_elements(items)x)then raise exception using errcode='22023',message='Auxiliar de Costos Pendientes: referencias repetidas.';end if;
 delete from pending_cost_private.opening_items where run_id=rid and not is_active;
 for p in select value from jsonb_array_elements(items)loop
  begin
   resolved:=pending_cost_private.resolve_opening(p,r);fp:=md5(resolved::text);
   select *into existing from pending_cost_private.opening_items where subsidiary_id=r.subsidiary_id and reference=resolved->>'reference'and is_active;
   if found then if existing.fingerprint<>fp or existing.run_id<>rid then raise exception 'La referencia ya fue cargada con otros datos y conserva su historial.';end if;continue;end if;
   insert into pending_cost_private.opening_items(run_id,subsidiary_id,reference,origin_date,period_type,currency_id,historical_rate,party,note,initial_local,initial_original,lines,raw_payload,fingerprint)
   values(rid,r.subsidiary_id,resolved->>'reference',(resolved->>'originDate')::date,resolved->>'periodType',(resolved->>'currencyId')::bigint,(resolved->>'rate')::numeric,resolved->>'party',resolved->>'note',(resolved->>'initialLocal')::numeric,(resolved->>'initialOriginal')::numeric,resolved->'lines',p,fp);
  exception when others then raise exception using errcode='22023',message='Auxiliar de Costos Pendientes '||coalesce(p->>'reference','')||': '||sqlerrm;end;
 end loop;
end$$;

create function pending_cost_private.opening_preview(rid bigint)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare reconciliation jsonb:='[]';items jsonb;summary jsonb;
begin
 if exists(select 1 from pending_cost_private.opening_items where run_id=rid)then
  with ledger as(select l.account_id,l.currency_id,sum(l.local_credit-l.local_debit)amount,sum(case when l.local_credit>0 then l.foreign_amount else -l.foreign_amount end)original from public.opening_balance_lines l join public.chart_accounts a using(account_id)where l.run_id=rid and l.source_type='GL'and a.account_number~'^224'group by l.account_id,l.currency_id),
  auxiliary as(select(x->>'account_id')::bigint account_id,i.currency_id,sum((x->>'local_credit')::numeric)amount,sum((x->>'credit')::numeric)original from pending_cost_private.opening_items i cross join lateral jsonb_array_elements(i.lines)x where i.run_id=rid and x->>'account_number'~'^224'group by(x->>'account_id')::bigint,i.currency_id),
  merged as(select coalesce(l.account_id,a.account_id)account_id,coalesce(l.currency_id,a.currency_id)currency_id,coalesce(l.amount,0)ledger,coalesce(a.amount,0)auxiliary,coalesce(l.original,0)ledger_original,coalesce(a.original,0)auxiliary_original from ledger l full join auxiliary a using(account_id,currency_id))
  select coalesce(jsonb_agg(jsonb_build_object('account',a.account_number,'currency',c.currency_code,'ledger',m.ledger,'auxiliary',m.auxiliary,'difference',m.ledger-m.auxiliary,'ledgerOriginal',m.ledger_original,'auxiliaryOriginal',m.auxiliary_original,'originalDifference',m.ledger_original-m.auxiliary_original)order by a.account_number,c.currency_code),'[]'::jsonb)into reconciliation from merged m join public.chart_accounts a using(account_id)join public.currencies c using(currency_id);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'reference',i.reference,'originDate',i.origin_date,'periodType',i.period_type,'party',i.party,'currency',c.currency_code,'rate',i.historical_rate,'initialLocal',i.initial_local,'initialOriginal',i.initial_original,'created',i.is_active,'note',i.note)order by i.id),'[]'::jsonb),
 jsonb_build_object('count',count(*),'pendingCount',count(*)filter(where not is_active),'initialLocal',coalesce(sum(initial_local),0),'balanced',coalesce((select bool_and(abs((x->>'difference')::numeric)<=.000001 and abs((x->>'originalDifference')::numeric)<=.000001)from jsonb_array_elements(reconciliation)x),true))into items,summary from pending_cost_private.opening_items i join public.currencies c using(currency_id)where run_id=rid;
 return jsonb_build_object('costItems',items,'costSummary',summary,'costReconciliation',reconciliation);
end$$;

-- Retain the secured opening engines and append the cost auxiliary to their workflow.
alter function public.opening_balance_preview(bigint)rename to opening_preview_before_costs;
alter function public.opening_preview_before_costs(bigint)set schema pending_cost_private;
alter function public.opening_balance_validate(jsonb)rename to opening_validate_before_costs;
alter function public.opening_validate_before_costs(jsonb)set schema pending_cost_private;
alter function public.opening_balance_post(bigint)rename to opening_post_before_costs;
alter function public.opening_post_before_costs(bigint)set schema pending_cost_private;
alter function public.opening_balance_reverse(bigint)rename to opening_reverse_before_costs;
alter function public.opening_reverse_before_costs(bigint)set schema pending_cost_private;
create function public.opening_balance_preview(p_run_id bigint)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$declare result jsonb;begin result:=pending_cost_private.opening_preview_before_costs(p_run_id);return result||pending_cost_private.opening_preview(p_run_id);end$$;
create function public.opening_balance_validate(p jsonb)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=opening_balance_private.lock_scope('create');result jsonb;rid bigint;k text;has_others boolean:=false;
begin
 if jsonb_typeof(p)is distinct from 'object'or nullif(p->>'expectedSubsidiaryId','')::bigint is distinct from sid then raise exception using errcode='42501',message='La subsidiaria cambió; vuelva a cargar la apertura.';end if;
 if p?'costs'and(jsonb_typeof(p->'costs')is distinct from 'array'or jsonb_array_length(p->'costs')>25000)then raise exception using errcode='22023',message='Auxiliar de Costos Pendientes: archivo inválido o demasiado grande.';end if;
 for k in select unnest(array['rows','assets','pending','banks'])loop
  if p?k then if jsonb_typeof(p->k)is distinct from 'array'then raise exception using errcode='22023',message='Archivo de apertura inválido.';end if;has_others:=has_others or jsonb_array_length(p->k)>0;end if;
 end loop;
 if not has_others and jsonb_array_length(coalesce(p->'costs','[]'))>0 then
  select id into rid from public.opening_balance_runs where subsidiary_id=sid and opening_date=(p->>'openingDate')::date and status in('VALIDATED','POSTED')order by id desc limit 1 for update;
  if rid is null then raise exception using errcode='22023',message='Cargue el Libro Mayor junto al auxiliar de costos pendientes o valide primero la apertura.';end if;
 else result:=pending_cost_private.opening_validate_before_costs(p-'costs');rid:=(result->'run'->>'id')::bigint;end if;
 if jsonb_array_length(coalesce(p->'costs','[]'))>0 then perform pending_cost_private.stage_opening(rid,p->'costs');end if;
 return public.opening_balance_preview(rid);
end$$;
create function public.opening_balance_post(p_run_id bigint)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare r public.opening_balance_runs;item pending_cost_private.opening_items;result jsonb;
begin
 r:=opening_balance_private.run(p_run_id,'create',true);
 if not(pending_cost_private.opening_preview(p_run_id)->'costSummary'->>'balanced')::boolean then raise exception using errcode='55000',message='El auxiliar de costos pendientes no concilia con las cuentas 224 del Mayor en ambas monedas.';end if;
 for item in select *from pending_cost_private.opening_items where run_id=p_run_id and not is_active loop
  if md5(pending_cost_private.resolve_opening(item.raw_payload,r)::text)<>item.fingerprint then raise exception using errcode='55000',message='Los catálogos cambiaron. Valide nuevamente el auxiliar de costos pendientes.';end if;
 end loop;
 result:=pending_cost_private.opening_post_before_costs(p_run_id);
 if not exists(select 1 from public.opening_balance_runs where id=p_run_id and status='POSTED')then raise exception using errcode='55000',message='La apertura debe estar contabilizada antes de activar el auxiliar.';end if;
 update pending_cost_private.opening_items set is_active=true where run_id=p_run_id and not is_active;
 return result||public.opening_balance_preview(p_run_id);
end$$;
create function public.opening_balance_reverse(p_run_id bigint)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare r public.opening_balance_runs;result jsonb;
begin
 r:=opening_balance_private.run(p_run_id,'delete',true);
 if exists(select 1 from pending_cost_private.reversals rv join pending_cost_private.opening_items i on i.id=rv.source_opening_id where i.run_id=p_run_id)then raise exception using errcode='55000',message='La apertura tiene reversiones de costos pendientes y conserva su historial.';end if;
 result:=pending_cost_private.opening_reverse_before_costs(p_run_id);
 update pending_cost_private.opening_items set is_active=false where run_id=p_run_id and is_active;
 return result||public.opening_balance_preview(p_run_id);
end$$;

-- Imported sources are auxiliary records, never additional opening journals or GL entries.
create function pending_cost_private.source_record(source_id bigint,sid bigint,locking boolean)returns public.journal language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare src public.journal;i pending_cost_private.opening_items;r public.opening_balance_runs;
begin
 if source_id>0 then
  if locking then select j.*into src from public.journal j join public.transaction_types t on t.name=j.journal_type and t.abbreviation='ASI_COS'where j.journal_id=source_id and j.subsidiary_id=sid and j.status='CONTABILIZADO'and j.reversed_from_journal_id is null for update of j;
  else select j.*into src from public.journal j join public.transaction_types t on t.name=j.journal_type and t.abbreviation='ASI_COS'where j.journal_id=source_id and j.subsidiary_id=sid and j.status='CONTABILIZADO'and j.reversed_from_journal_id is null;end if;
 else
  select *into i from pending_cost_private.opening_items where id=-source_id and subsidiary_id=sid and is_active;
  if i.id is not null then
   if locking then select *into r from public.opening_balance_runs where id=i.run_id and subsidiary_id=sid for update;perform 1 from pending_cost_private.opening_items where id=i.id for update;
   else select *into r from public.opening_balance_runs where id=i.run_id and subsidiary_id=sid;end if;
   if r.status='POSTED'and exists(select 1 from pending_cost_private.opening_items where id=i.id and is_active)then
    select *into src from public.journal where journal_id=r.journal_id and subsidiary_id=sid and status='CONTABILIZADO';
    if src.journal_id is not null then src.journal_id:=source_id;src.journal_number:=i.reference;src.journal_date:=r.opening_date+1;src.currency_id:=i.currency_id;src.exchange_rate:=i.historical_rate;src.journal_type:='Costos Pendientes';src.total_debit:=i.initial_original;src.total_credit:=i.initial_original;end if;
   end if;
  end if;
 end if;
 if src.journal_id is null then raise exception using errcode='42501',message='Costo pendiente no disponible en la subsidiaria activa.';end if;return src;
end$$;
create function pending_cost_private.source_lines(source_id bigint)returns setof public.journal_line language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if source_id>0 then return query select *from public.journal_line where journal_id=source_id;
 else return query select(jsonb_populate_record(null::public.journal_line,x||jsonb_build_object('journal_id',source_id))).*from pending_cost_private.opening_items i cross join lateral jsonb_array_elements(i.lines)x where i.id=-source_id and i.is_active;end if;
end$$;
create function pending_cost_private.source_gl(source_id bigint)returns setof public.gl_impact language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if source_id>0 then return query select g.*from public.gl_impact g join public.journal j using(transaction_id)where j.journal_id=source_id;
 else return query select(jsonb_populate_record(null::public.gl_impact,jsonb_build_object('gl_impact_id',row_number()over(order by books.accounting_book_id,ord),'transaction_id',j.transaction_id,'account_id',x->'account_id','subsidiary_id',i.subsidiary_id,'fiscal_period_id',j.fiscal_period_id,'accounting_book_id',books.accounting_book_id,'debit_amount',x->'local_debit','credit_amount',x->'local_credit','debit_fx',x->'debit','credit_fx',x->'credit','original_currency_id',i.currency_id,'posting_date',r.opening_date))).*
  from pending_cost_private.opening_items i join public.opening_balance_runs r on r.id=i.run_id join public.journal j on j.journal_id=r.journal_id
  cross join lateral jsonb_array_elements(i.lines)with ordinality z(x,ord)cross join lateral(select distinct accounting_book_id from public.gl_impact where transaction_id=j.transaction_id)books where i.id=-source_id and i.is_active and r.status='POSTED';end if;
end$$;

do $patch$declare d text;old text;replacement text;start_pos integer;end_pos integer;begin
 d:=pg_get_functiondef('pending_cost_private.plan(bigint,numeric,numeric)'::regprocedure);
 d:=replace(d,'from public.journal_line where journal_id=jid','from pending_cost_private.source_lines(jid)');
 d:=replace(d,'from public.journal_line l where journal_id=jid','from pending_cost_private.source_lines(jid) l');
 old:='from public.gl_impact g join public.journal j on j.transaction_id=g.transaction_id where j.journal_id=jid';
 if position(old in d)=0 then raise exception 'Unexpected cost plan';end if;d:=replace(d,old,'from pending_cost_private.source_gl(jid) g');
 d:=replace(d,'from pending_cost_private.source_gl(jid) g and','from pending_cost_private.source_gl(jid) g where');execute d;
 d:=pg_get_functiondef('public.reverse_pending_cost_journal(bigint,jsonb)'::regprocedure);
 start_pos:=position(' select j.* into src from public.journal j'in d);end_pos:=position(' select * into prior from pending_cost_private.reversals'in d);
 if start_pos=0 or end_pos<=start_pos then raise exception 'Unexpected cost reversal source lookup';end if;
 d:=overlay(d placing E' src:=pending_cost_private.source_record(p_journal_id,sid,true);\n'from start_pos for end_pos-start_pos);
 d:=replace(d,'source_journal_id=p_journal_id','source_key=p_journal_id');d:=replace(d,'prior.source_journal_id<>p_journal_id','prior.source_key<>p_journal_id');
 d:=replace(d,'subsidiary_id,source_journal_id,reversal_journal_id,request_id','subsidiary_id,source_journal_id,source_opening_id,reversal_journal_id,request_id');
 d:=replace(d,'values(sid,p_journal_id,jid,request_key','values(sid,case when p_journal_id>0 then p_journal_id end,case when p_journal_id<0 then -p_journal_id end,jid,request_key');
 d:=replace(d,'public.app_user_id(),src.journal_id)','public.app_user_id(),case when p_journal_id>0 then src.journal_id end)');execute d;
end $patch$;
create or replace function public.pending_cost_reversal_options(p_journal_id bigint)returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_cost_private.access(true);src public.journal;initial numeric;reversed numeric;
begin src:=pending_cost_private.source_record(p_journal_id,sid,false);select sum(debit)into initial from pending_cost_private.source_lines(p_journal_id);select coalesce(sum(amount),0)into reversed from pending_cost_private.reversals where source_key=p_journal_id;
 return jsonb_build_object('journalId',p_journal_id,'number',src.journal_number,'date',src.journal_date,'currency',(select currency_code from public.currencies where currency_id=src.currency_id),'rate',src.exchange_rate,'initial',initial,'reversed',reversed,'balance',initial-reversed,'today',current_date);end$$;
alter function public.run_pending_cost_control_report(jsonb)rename to run_cost_report_before_opening;
alter function public.run_cost_report_before_opening(jsonb)set schema pending_cost_private;
create function public.run_pending_cost_control_report(p_filters jsonb default '{}')returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;sid bigint:=pending_cost_private.access();df date:=coalesce(nullif(p_filters->>'dateFrom','')::date,date_trunc('year',current_date)::date);dt date:=coalesce(nullif(p_filters->>'dateTo','')::date,current_date);additional jsonb;
begin
 result:=pending_cost_private.run_cost_report_before_opening(p_filters);
 with base as(select i.*,r.opening_date,r.journal_id,c.currency_code,lc.currency_code local_currency,
  coalesce((select sum(amount)from pending_cost_private.reversals rv where rv.source_opening_id=i.id and rv.reversal_date<=dt),0)reversed,
  case when i.period_type='ANTERIOR'or extract(year from i.origin_date)<extract(year from dt)then 'ANTERIOR'else'ACTUAL'end period
 from pending_cost_private.opening_items i join public.opening_balance_runs r on r.id=i.run_id join public.currencies c on c.currency_id=i.currency_id join public.subsidiaries s on s.subsidiary_id=i.subsidiary_id join public.currencies lc on lc.currency_id=s.currency_id
 where i.subsidiary_id=sid and i.is_active and r.status='POSTED'and r.opening_date between df and dt
  and(nullif(p_filters->>'costCenterId','')is null or exists(select 1 from jsonb_array_elements(i.lines)x where x->>'cost_center_id'=p_filters->>'costCenterId')))
 select coalesce(jsonb_agg(jsonb_build_object('journalId',-b.id,'openingSource',true,'openingJournalId',b.journal_id,'openingDate',b.opening_date,'number',b.reference,'date',b.origin_date,'note',b.note,'party',coalesce(nullif(b.party,''),'Sin tercero asignado'),
 'costCenters',coalesce((select string_agg(distinct cc.name,', ')from jsonb_array_elements(b.lines)x join public.cost_centers cc on cc.cost_center_id=(x->>'cost_center_id')::bigint),'Sin asignar'),
 'currency',b.currency_code,'localCurrency',b.local_currency,'rate',b.historical_rate,'initial',b.initial_original,'localInitial',b.initial_local,'reversed',b.reversed,'balance',b.initial_original-b.reversed,'periodType',b.period,
 'state',case when b.reversed=0 then'PENDIENTE'when b.reversed=b.initial_original then'REVERSADO_TOTAL'else'REVERSADO_PARCIAL'end,
 'reversals',coalesce((select jsonb_agg(jsonb_build_object('id',rv.id,'journalId',rv.reversal_journal_id,'number',j.journal_number,'date',rv.reversal_date,'amount',rv.amount,'reason',rv.reason,'user',concat_ws(' ',u.first_name,u.last_name),'role',ro.role_name)order by rv.reversal_date,rv.id)from pending_cost_private.reversals rv join public.journal j on j.journal_id=rv.reversal_journal_id join public.users u on u.user_id=rv.user_id join public.roles ro on ro.role_id=rv.role_id where rv.source_opening_id=b.id and rv.reversal_date<=dt),'[]'::jsonb))order by b.origin_date,b.id),'[]'::jsonb)into additional from base b where nullif(p_filters->>'periodType','')is null or period=p_filters->>'periodType';
 return result||jsonb_build_object('rows',(result->'rows')||additional);
end$$;

do $acl$declare f regprocedure;begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='pending_cost_private'loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f);end loop;
 foreach f in array array['public.opening_balance_preview(bigint)'::regprocedure,'public.opening_balance_validate(jsonb)'::regprocedure,'public.opening_balance_post(bigint)'::regprocedure,'public.opening_balance_reverse(bigint)'::regprocedure,'public.run_pending_cost_control_report(jsonb)'::regprocedure,'public.pending_cost_reversal_options(bigint)'::regprocedure]loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f);execute format('grant execute on function %s to authenticated',f);end loop;
end $acl$;
notify pgrst,'reload schema';

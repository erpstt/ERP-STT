set local lock_timeout='5s';set local statement_timeout='60s';
create table dominican_fiscal_private.profiles(
 subsidiary_id bigint primary key references public.subsidiaries(subsidiary_id),
 regime text not null check(regime in('electronic','traditional','mixed')),
 confirmed_at timestamptz not null default now()
);
alter table dominican_fiscal_private.profiles enable row level security;
-- The user confirmed the three current Dominican subsidiaries are 100% electronic.
do $$begin
 if (select count(*) from public.subsidiaries s join public.countries c using(country_id) where upper(btrim(c.country_code_iso2))='DO')<>3 then raise exception 'Revise las subsidiarias antes de configurar el régimen confirmado.';end if;
end$$;
insert into dominican_fiscal_private.profiles(subsidiary_id,regime)
select s.subsidiary_id,'electronic' from public.subsidiaries s join public.countries c using(country_id) where upper(btrim(c.country_code_iso2))='DO';
create table dominican_fiscal_private.report_snapshots(
 id bigint generated always as identity primary key,subsidiary_id bigint not null references public.subsidiaries(subsidiary_id),
 format text not null check(format in('606','607')),period text not null check(period~'^20[0-9]{2}(0[1-9]|1[0-2])$'),
 source jsonb not null,created_at timestamptz not null default now(),created_by uuid not null
);
create index dominican_report_history on dominican_fiscal_private.report_snapshots(subsidiary_id,period,format,id desc);
alter table dominican_fiscal_private.report_snapshots enable row level security;
revoke all on all tables in schema dominican_fiscal_private from public,anon,authenticated,service_role;
revoke all on all sequences in schema dominican_fiscal_private from public,anon,authenticated,service_role;

create view dominican_fiscal_private.documents with(security_invoker=true) as
select 'purchase'::text kind,i.invoice_id id,i.subsidiary_id,null::bigint invoice_id,i.invoice_number number,i.invoice_date date,i.total_amount amount,i.currency_id,i.exchange_rate,i.journal_id,
 coalesce((select sum(w.withholding_amount) from public.supplier_invoice_withholding w where w.invoice_id=i.invoice_id and w.recognized_at_invoice),0) invoice_withholding
from public.supplier_invoice i
union all select 'sale',i.invoice_id,i.subsidiary_id,null::bigint,i.invoice_number,i.invoice_date,i.total_amount,i.currency_id,i.exchange_rate,i.journal_id,
 coalesce((select sum(w.withholding_amount) from public.sales_invoice_withholding w where w.invoice_id=i.invoice_id and w.recognized_at_invoice),0)
from public.invoice i
union all select 'purchase-credit',n.cn_id,i.subsidiary_id,n.invoice_id,n.cn_number,n.note_date,n.amount,n.currency_id,n.exchange_rate,n.journal_id,0 from public.supplier_credit_note n join public.supplier_invoice i using(invoice_id)
union all select 'purchase-debit',n.dn_id,i.subsidiary_id,n.invoice_id,n.dn_number,n.note_date,n.amount,n.currency_id,n.exchange_rate,n.journal_id,0 from public.supplier_debit_note n join public.supplier_invoice i using(invoice_id)
union all select 'sale-credit',n.cn_id,i.subsidiary_id,n.invoice_id,n.cn_number,n.note_date,n.amount,n.currency_id,n.exchange_rate,n.journal_id,0 from public.credit_note n join public.invoice i using(invoice_id)
union all select 'sale-debit',n.dn_id,i.subsidiary_id,n.invoice_id,n.dn_number,n.note_date,n.amount,n.currency_id,n.exchange_rate,n.journal_id,0 from public.debit_note n join public.invoice i using(invoice_id);
create view dominican_fiscal_private.payments with(security_invoker=true) as
select 'purchase'::text side,p.payment_id,p.payment_date date,t.subsidiary_id,a.invoice_id,sum(a.amount) amount,p.journal_id,
 coalesce((select sum(w.withholding_amount) from public.supplier_payment_withholding w where w.payment_id=p.payment_id and w.invoice_id=a.invoice_id),0) withholding
from public.supplier_payment_application a join public.supplier_payment p using(payment_id) join public."transaction" t using(transaction_id)
group by p.payment_id,p.payment_date,t.subsidiary_id,a.invoice_id,p.journal_id
union all
select 'sale',p.payment_id,p.payment_date,t.subsidiary_id,a.invoice_id,sum(a.amount),p.journal_id,
 coalesce((select sum(w.withholding_amount) from public.customer_payment_withholding w where w.payment_id=p.payment_id and w.invoice_id=a.invoice_id),0)
from public.customer_payment_application a join public.customer_payment p using(payment_id) join public."transaction" t using(transaction_id)
group by p.payment_id,p.payment_date,t.subsidiary_id,a.invoice_id,p.journal_id;
revoke all on dominican_fiscal_private.documents,dominican_fiscal_private.payments from public,anon,authenticated,service_role;

create function dominican_fiscal_private.report_source(p_sid bigint,p_format text,p_period text)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare first_day date:=to_date(p_period||'01','YYYYMMDD');next_day date:=first_day+interval '1 month';d record;result jsonb;docs jsonb:='[]';events jsonb;rate numeric;due numeric;original_ncf text;original_date date;native_tax numeric;counter int:=0;profile text;company_name text;rnc text;local_code text;same_rnc int;
begin
 select coalesce(s.legal_name,s.name),regexp_replace(s.tax_id,'[^0-9]','','g'),cur.currency_code into company_name,rnc,local_code from public.subsidiaries s join public.currencies cur using(currency_id) where s.subsidiary_id=p_sid;
 select regime into profile from dominican_fiscal_private.profiles where subsidiary_id=p_sid;
 select count(*) into same_rnc from public.subsidiaries s join public.countries c using(country_id) where upper(btrim(c.country_code_iso2))='DO' and regexp_replace(s.tax_id,'[^0-9]','','g')=rnc;
 for d in
 select x.*,cur.currency_code,c.data fiscal,c.version capture_version,j.status journal_status,
 exists(select 1 from public.journal r where r.reversed_from_journal_id=x.journal_id and r.journal_date<next_day) reversed
 from dominican_fiscal_private.documents x left join public.currencies cur using(currency_id)
 left join public.journal j on j.journal_id=x.journal_id and j.subsidiary_id=p_sid
 left join dominican_fiscal_private.capture c on c.subsidiary_id=p_sid and c.kind=x.kind and c.source_id=x.id and c.related_id=0
 where x.subsidiary_id=p_sid and x.kind like(case p_format when '606' then 'purchase%' else 'sale%' end) and x.date<next_day
 and (x.date>=first_day or (x.kind in('purchase','sale') and exists(select 1 from dominican_fiscal_private.payments p where p.subsidiary_id=p_sid and p.side=x.kind and p.invoice_id=x.id and p.date>=first_day and p.date<next_day)))
 order by x.date,x.kind,x.id limit 20001
 loop
  counter:=counter+1;if counter>20000 then raise exception using errcode='22023',message='El período excede 20 000 documentos; revise el alcance del reporte.';end if;
  rate:=case when d.currency_code='DOP' then 1 when d.exchange_rate>0 then d.exchange_rate else null end;
  case d.kind
  when 'purchase' then select sum(l.tax_amount) into native_tax from public.supplier_invoice_line l where l.invoice_id=d.id;
  when 'sale' then select sum(l.tax_amount) into native_tax from public.sales_invoice_line l where l.invoice_id=d.id;
  when 'purchase-credit' then select sum(l.tax_amount) into native_tax from public.supplier_note_line l where l.note_kind='CREDIT' and l.note_id=d.id;
  when 'purchase-debit' then select sum(l.tax_amount) into native_tax from public.supplier_note_line l where l.note_kind='DEBIT' and l.note_id=d.id;
  when 'sale-credit' then select sum(l.tax_amount) into native_tax from public.sales_note_line l where l.note_kind='CREDIT' and l.note_id=d.id;
  when 'sale-debit' then select sum(l.tax_amount) into native_tax from public.sales_note_line l where l.note_kind='DEBIT' and l.note_id=d.id;
  end case;
  events:='[]';due:=greatest(d.amount-d.invoice_withholding,0);original_ncf:=null;original_date:=null;
  if d.kind in('purchase','sale') then
   due:=least(due,due+coalesce((select sum(case when n.kind like '%-credit' then -n.amount else n.amount end) from dominican_fiscal_private.documents n join public.journal nj on nj.journal_id=n.journal_id and nj.subsidiary_id=p_sid and nj.status='CONTABILIZADO' where n.subsidiary_id=p_sid and n.invoice_id=d.id and n.kind like d.kind||'-%' and n.date<next_day and not exists(select 1 from public.journal nr where nr.reversed_from_journal_id=n.journal_id and nr.journal_date<next_day)),0));
   select coalesce(jsonb_agg(jsonb_build_object('id',p.payment_id,'date',p.date,'amount',round(p.amount*rate*100),'nativeWithholding',round(p.withholding*rate*100),'fiscal',ec.data,'version',coalesce(ec.version,0)) order by p.date,p.payment_id),'[]') into events
   from dominican_fiscal_private.payments p join public.journal pj on pj.journal_id=p.journal_id and pj.subsidiary_id=p_sid and pj.status='CONTABILIZADO'
   left join dominican_fiscal_private.capture ec on ec.subsidiary_id=p_sid and ec.kind=case d.kind when 'purchase' then 'supplier-payment' else 'customer-payment' end and ec.source_id=p.payment_id and ec.related_id=d.id
   where p.subsidiary_id=p_sid and p.side=d.kind and p.invoice_id=d.id and p.date<next_day and not exists(select 1 from public.journal pr where pr.reversed_from_journal_id=p.journal_id and pr.journal_date<next_day);
   if jsonb_array_length(events)>10000 then raise exception using errcode='22023',message='El comprobante excede el límite de aplicaciones del reporte.';end if;
  else
   select oc.data->>'ncf',i.date into original_ncf,original_date from dominican_fiscal_private.documents i left join dominican_fiscal_private.capture oc on oc.subsidiary_id=p_sid and oc.kind=i.kind and oc.source_id=i.id and oc.related_id=0 where i.subsidiary_id=p_sid and i.kind=case when d.kind like 'purchase%' then 'purchase' else 'sale' end and i.id=d.invoice_id;
  end if;
  docs:=docs||jsonb_build_array(jsonb_build_object('kind',d.kind,'id',d.id,'invoiceId',d.invoice_id,'number',d.number,'date',d.date,'total',round(d.amount*rate*100),'tax',round(native_tax*rate*100),'due',round(greatest(due,0)*rate*100),'invoiceWithholding',round(d.invoice_withholding*rate*100),'posted',coalesce(d.journal_status='CONTABILIZADO',false),'reversed',d.reversed,'currency',d.currency_code,'rate',rate,'fiscal',d.fiscal,'version',coalesce(d.capture_version,0),'payments',events,'originalNcf',original_ncf,'originalDate',original_date));
 end loop;
 return jsonb_build_object('schemaVersion',1,'subsidiaryId',p_sid,'company',company_name,'rnc',rnc,'localCurrency',local_code,'sameRncCount',same_rnc,'period',p_period,'format',p_format,'regime',profile,'documents',docs,'generatedAt',now());
end$$;
revoke all on function dominican_fiscal_private.report_source(bigint,text,text) from public,anon,authenticated,service_role;

create function public.dominican_fiscal_report(p_action text,p_format text,p_period text,p_snapshot bigint default null)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=report_template_private.enter('reports:accounting-reports','view');country text;src jsonb;snapshot_id bigint;existing_source jsonb;
begin
 perform public.security_assert_role_access('reports:dominican-fiscal','view');
 select c.country_code_iso2 into country from public.subsidiaries s join public.countries c using(country_id) where s.subsidiary_id=sid;
 if upper(btrim(country)) is distinct from 'DO' then raise exception using errcode='42501',message='Este reporte solo aplica a subsidiarias de República Dominicana.';end if;
 if p_action is null or p_action not in('source','snapshot','history','get') or p_format is null or p_format not in('606','607') or p_period is null or p_period!~'^20[0-9]{2}(0[1-9]|1[0-2])$' or p_period<'201807' then raise exception using errcode='22023',message='Revise el formato y el período mensual (AAAAMM).';end if;
 if p_action='history' then return(select coalesce(jsonb_agg(x order by id desc),'[]') from(select id,created_at,format,period from dominican_fiscal_private.report_snapshots where subsidiary_id=sid and format=p_format and period=p_period order by id desc limit 100)x);end if;
 if p_action='get' then
  select source||jsonb_build_object('snapshotId',id) into src from dominican_fiscal_private.report_snapshots where id=p_snapshot and subsidiary_id=sid and format=p_format and period=p_period;
  if src is null then raise exception using errcode='42501',message='Versión fuera de la subsidiaria o del período seleccionado.';end if;return src;
 end if;
 src:=dominican_fiscal_private.report_source(sid,p_format,p_period);
 if p_action='snapshot' then
  if octet_length(src::text)>20000000 then raise exception using errcode='22023',message='El reporte excede el tamaño permitido.';end if;
  perform pg_advisory_xact_lock(hashtextextended('do-report:'||sid||':'||p_format||':'||p_period,0));
  select id,source into snapshot_id,existing_source from dominican_fiscal_private.report_snapshots where subsidiary_id=sid and format=p_format and period=p_period and source-'generatedAt'=src-'generatedAt' order by id desc limit 1;
  if snapshot_id is null then
   if(select count(*) from dominican_fiscal_private.report_snapshots where subsidiary_id=sid and format=p_format and period=p_period)>=250 then raise exception using errcode='22023',message='El período alcanzó el límite de versiones de revisión.';end if;
   insert into dominican_fiscal_private.report_snapshots(subsidiary_id,format,period,source,created_by)values(sid,p_format,p_period,src,auth.uid())returning id into snapshot_id;
  else src:=existing_source;
  end if;
  src:=src||jsonb_build_object('snapshotId',snapshot_id);
 end if;
 return src;
end$$;
revoke all on function public.dominican_fiscal_report(text,text,text,bigint)from public,anon,service_role;
grant execute on function public.dominican_fiscal_report(text,text,text,bigint)to authenticated;

-- Allow anonymous consumption capture without inventing an identity number.
do $patch$declare definition text:=pg_get_functiondef('public.dominican_fiscal_capture(text,text,bigint,jsonb,bigint,bigint)'::regprocedure);marker text:=$m$if coalesce(p_data->>'identityType','') not in('1','2','3') or nullif(btrim(p_data->>'identity'),'') is null then$m$;replacement text:=$r$if not ((p_data->>'format'='607') and (p_data->>'ncf' like 'B02%' or p_data->>'modifiedNcf' like 'B02%') and (p_data->>'goods')::numeric+(p_data->>'services')::numeric<25000000 and p_data->>'identityType'='0' and p_data->>'identity'='') and (coalesce(p_data->>'identityType','') not in('1','2','3') or nullif(btrim(p_data->>'identity'),'') is null) then$r$;begin
 if position(marker in definition)=0 then raise exception 'La captura fiscal no coincide con la versión esperada.';end if;
 execute replace(definition,marker,replacement);
end $patch$;
notify pgrst,'reload schema';

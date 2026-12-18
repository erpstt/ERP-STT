set local lock_timeout='5s';set local statement_timeout='60s';
alter table public.sales_invoice_line add column cr_tax_snapshot jsonb;
alter table public.journal_line add column sales_tax_net numeric(24,6)check(sales_tax_net>=0 and sales_tax_net::text not in('NaN','Infinity','-Infinity'));

create function sales_invoice_private.cr_exemption_for_line(sid bigint,cid bigint,day date,ln jsonb)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare rate numeric:=coalesce(nullif(ln->>'tax_rate','')::numeric,0);base numeric:=round((ln->>'quantity')::numeric*(ln->>'unit_price')::numeric,6);gross numeric;exempt numeric:=0;points numeric;profile jsonb;cabys text;mapping jsonb;matches jsonb;a jsonb;auth jsonb;
begin
 if not exists(select 1 from public.subsidiaries s join public.countries c using(country_id)where s.subsidiary_id=sid and c.country_code_iso2='CR')then return null;end if;
 gross:=round(base*rate/100,6);
 select data->>'codigoCabys'into cabys from gentia_fe_cr.profiles where subsidiary_id=sid and kind='product'and entity_id=nullif(ln->>'product_id','')::bigint;
 select gentia_fe_cr.tax_equivalence(nullif(ln->>'tax_code_id','')::bigint,f.data)into mapping from (select 1)x left join gentia_fe_cr.profiles f on f.subsidiary_id=sid and f.kind='tax'and f.entity_id=nullif(ln->>'tax_code_id','')::bigint;
 if rate>0 and mapping->>'codigo'='01'then
  select data->'exoneraciones'into profile from gentia_fe_cr.profiles where subsidiary_id=sid and kind='customer'and entity_id=cid;
  select coalesce(jsonb_agg(x),'[]')into matches from jsonb_array_elements(coalesce(profile,'[]'))x
   where x->>'vigenciaDesde'<=day::text and(nullif(x->>'vigenciaHasta','')is null or x->>'vigenciaHasta'>=day::text)
   and x->>'tipoDocumento'not in('01','05','06','07','11')and((x->>'aplicaTodos')::boolean or(x->'cabys')?cabys);
  if jsonb_array_length(matches)>1 then raise exception using errcode='22023',message='Hay varias exoneraciones vigentes que cubren el producto. Revise la ficha fiscal del cliente antes de guardar.';end if;
  if jsonb_array_length(matches)=1 then
   a:=matches->0;points:=least(rate,(a->>'tarifaExonerada')::numeric);
   if points>0 then
    gross:=round(base*rate/100,5);exempt:=round(base*points/100,5);
    select jsonb_object_agg(key,value)into auth from jsonb_each(a)where key in('tipoDocumento','numeroDocumento','fechaEmision','nombreInstitucion','tipoDocumentoOTRO','nombreInstitucionOtros','articulo','inciso');
    auth:=auth||jsonb_build_object('tarifaExonerada',points,'montoExoneracion',exempt);
   end if;
  elsif cabys is null and exists(select 1 from jsonb_array_elements(coalesce(profile,'[]'))x where x->>'vigenciaDesde'<=day::text and(nullif(x->>'vigenciaHasta','')is null or x->>'vigenciaHasta'>=day::text)and x->>'tipoDocumento'not in('01','05','06','07','11')and not coalesce((x->>'aplicaTodos')::boolean,false))then
   raise exception using errcode='22023',message='Configure el CABYS del producto para determinar si la exoneración del cliente lo cubre.';
  end if;
 end if;
 return jsonb_build_object('version',1,'date',day,'cabys',cabys,'rate',rate,'grossTax',gross,'exemptTax',exempt,'netTax',gross-exempt,'authorization',auth);
end$$;
revoke all on function sales_invoice_private.cr_exemption_for_line(bigint,bigint,date,jsonb)from public,anon,authenticated,service_role;

do $patch$declare d text;old text;begin
 d:=pg_get_functiondef('sales_invoice_private.save_sales_invoice_without_withholding(jsonb,bigint)'::regprocedure);
 d:=replace(d,'num text;term payment_terms%rowtype;','num text;term payment_terms%rowtype;ex jsonb;');
 old:=$old$tax:=round(amt*coalesce(nullif(ln->>'tax_rate','')::numeric,0)/100,6);$old$;
 if(length(d)-length(replace(d,old,'')))/length(old)<>2 then raise exception 'Unexpected sales tax engine';end if;
 d:=replace(d,old,$new$ex:=sales_invoice_private.cr_exemption_for_line(sid,(payload->>'customer_id')::bigint,(payload->>'invoice_date')::date,ln);tax:=coalesce((ex->>'netTax')::numeric,round(amt*coalesce(nullif(ln->>'tax_rate','')::numeric,0)/100,6));$new$);
 d:=replace(d,'related_company_id)values(iid,prod.product_id','related_company_id,cr_tax_snapshot)values(iid,prod.product_id');
 d:=replace(d,$old$nullif(ln->>'related_company_id','')::bigint);insert into journal_line$old$,$new$nullif(ln->>'related_company_id','')::bigint,ex);insert into journal_line$new$);
 d:=replace(d,'location_id,cost_center_id,related_company_id)values(jid,prod.sales_account_id','location_id,cost_center_id,related_company_id,sales_tax_net)values(jid,prod.sales_account_id');
 d:=replace(d,$old$nullif(ln->>'related_company_id','')::bigint);end loop;insert into journal_line$old$,$new$nullif(ln->>'related_company_id','')::bigint,case when ex is not null then tax end);end loop;insert into journal_line$new$);
 execute d;
 d:=pg_get_functiondef('public.sync_journal_gl_impacts(bigint)'::regprocedure);
 old:='greatest(l.debit,l.credit)*coalesce(l.tax_rate,tax_code.rate_percentage,0)/100';
 if position(old in d)=0 then raise exception 'Unexpected GL tax engine';end if;
 d:=replace(d,old,'coalesce(l.sales_tax_net,greatest(l.debit,l.credit)*coalesce(l.tax_rate,tax_code.rate_percentage,0)/100)');
 d:=replace(d,$old$and coalesce(l.note,'') not like 'Retención %'$old$,$new$and coalesce(l.sales_tax_net,1)>0 and coalesce(l.note,'') not like 'Retención %'$new$);execute d;
 d:=pg_get_functiondef('public.sales_invoice_context(bigint,text)'::regprocedure);
 d:=replace(d,$old$'access',public.sales_invoice_access()$old$,$new$'crFiscalEnabled',exists(select 1 from public.subsidiaries s join public.countries c using(country_id)where s.subsidiary_id=sid and c.country_code_iso2='CR'),'access',public.sales_invoice_access()$new$);
 d:=replace(d,$old$'is_intercompany',c.is_intercompany,'subsidiary_ids'$old$,$new$'is_intercompany',c.is_intercompany,'cr_exoneraciones',(select data->'exoneraciones'from gentia_fe_cr.profiles where subsidiary_id=sid and kind='customer'and entity_id=c.customer_id),'subsidiary_ids'$new$);
 d:=replace(d,$old$'sales_account_id',p.sales_account_id,'product_usage'$old$,$new$'sales_account_id',p.sales_account_id,'cr_cabys',(select data->>'codigoCabys'from gentia_fe_cr.profiles where subsidiary_id=sid and kind='product'and entity_id=p.product_id),'product_usage'$new$);
 d:=replace(d,$old$to_jsonb(t)||jsonb_build_object('subsidiary_ids'$old$,$new$to_jsonb(t)||jsonb_build_object('cr_fiscal',(select gentia_fe_cr.tax_equivalence(t.tax_code_id,f.data)from(select 1)x left join gentia_fe_cr.profiles f on f.subsidiary_id=sid and f.kind='tax'and f.entity_id=t.tax_code_id),'subsidiary_ids'$new$);execute d;
 d:=pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure);
 d:=replace(d,$old$'producto',fp.data,$old$,$new$'crTaxSnapshot',l.cr_tax_snapshot,'producto',case when l.cr_tax_snapshot->>'cabys'is not null then coalesce(fp.data,'{}')||jsonb_build_object('codigoCabys',l.cr_tax_snapshot->>'cabys')else fp.data end,$new$);
 d:=replace(d,'tax_amount,note from public.sales_invoice_line','tax_amount,note,cr_tax_snapshot from public.sales_invoice_line');
 d:=replace(d,'tax_amount,note from public.sales_note_line','tax_amount,note,null::jsonb from public.sales_note_line');
 d:=replace(d,'tax_amount,note from public.supplier_invoice_line','tax_amount,note,null::jsonb from public.supplier_invoice_line');execute d;
 d:=pg_get_functiondef('sales_invoice_private.editable(bigint)'::regprocedure);
 old:='perform sales_invoice_private.period(i.fiscal_period_id,i.invoice_date);';
 d:=replace(d,old,$new$if exists(select 1 from gentia_fe_cr.documents where subsidiary_id=sid and source_kind='sale'and source_id=id)then raise exception using errcode='55000',message='La factura tiene un envío electrónico y conserva su historial. Corrija mediante el documento correspondiente.';end if;
 perform sales_invoice_private.period(i.fiscal_period_id,i.invoice_date);$new$);execute d;
 d:=pg_get_functiondef('sales_invoice_private.sales_invoice_delivery_snapshot(bigint)'::regprocedure);
 d:=replace(d,$old$'taxRate',l.tax_rate,'taxAmount',l.tax_amount,$old$,$new$'taxRate',l.tax_rate,'taxAmount',l.tax_amount,'taxExemptAmount',coalesce((l.cr_tax_snapshot->>'exemptTax')::numeric,0),'taxExemptionNumber',l.cr_tax_snapshot#>>'{authorization,numeroDocumento}',$new$);execute d;
end $patch$;
notify pgrst,'reload schema';

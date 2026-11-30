create function public.withholding_report_options()returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=asset_posting_private.identity();begin
 perform public.security_assert_role_access('reports:accounting-reports','view');
 perform public.security_assert_role_access('reports:withholdings','view');
 return jsonb_build_object('company',(select name from public.subsidiaries where subsidiary_id=sid),
 'localCurrency',(select c.currency_code from public.subsidiaries s join public.currencies c using(currency_id)where s.subsidiary_id=sid),
 'taxTypes',coalesce((select jsonb_agg(jsonb_build_object('id',t.tax_type_id,'name',t.type_name)order by t.type_name)from public.tax_types t where t.country_id=(select country_id from public.subsidiaries where subsidiary_id=sid)and exists(select 1 from public.tax_codes c where c.tax_type_id=t.tax_type_id and c.is_withholding)),'[]'),
 'codes',coalesce((select jsonb_agg(jsonb_build_object('id',c.tax_code_id,'name',c.code_name,'typeId',c.tax_type_id)order by c.code_name)from public.tax_codes c where c.is_withholding and c.country_id=(select country_id from public.subsidiaries where subsidiary_id=sid)),'[]'),
 'currencies',coalesce((select jsonb_agg(jsonb_build_object('id',c.currency_id,'name',c.currency_code)order by c.currency_code)from public.currencies c where exists(select 1 from public.supplier_invoice i where i.subsidiary_id=sid and i.currency_id=c.currency_id)or exists(select 1 from public.invoice i where i.subsidiary_id=sid and i.currency_id=c.currency_id)),'[]'));
end$$;

create function public.run_withholding_report(p jsonb)returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=asset_posting_private.identity();date_from date:=(p->>'dateFrom')::date;date_to date:=(p->>'dateTo')::date;result jsonb;
begin
 perform public.security_assert_role_access('reports:accounting-reports','view');
 perform public.security_assert_role_access('reports:withholdings','view');
 if date_from is null or date_to is null or date_from>date_to or coalesce(p->>'partyType','ALL')not in('ALL','Proveedor','Cliente')then raise exception using errcode='22023',message='Revise las fechas y el tipo de tercero.';end if;
 with events as(
 select 'SI-'||w.invoice_withholding_id as id,'Proveedor'::text as party_type,s.company_name as party_name,s.tax_id,
 i.invoice_number,i.invoice_date as date,'Factura'::text as origin,i.invoice_number as document,i.currency_id,i.exchange_rate,
 w.tax_code_id,w.calculation_base,w.base_amount,w.rate_percentage,w.withholding_amount,w.liability_account_id as account_id,i.journal_id as journal_id,i.journal_id as source_journal
 from public.supplier_invoice_withholding w join public.supplier_invoice i using(invoice_id)join public.suppliers s using(supplier_id)
 where i.subsidiary_id=sid and w.recognized_at_invoice
 union all
 select 'CI-'||w.invoice_withholding_id,'Cliente',s.company_name,s.tax_id,i.invoice_number,i.invoice_date,'Factura',i.invoice_number,i.currency_id,invj.exchange_rate,
 w.tax_code_id,w.calculation_base,w.base_amount,w.rate_percentage,w.withholding_amount,w.asset_account_id,i.journal_id,i.journal_id
 from public.sales_invoice_withholding w join public.invoice i using(invoice_id)join public.customers s using(customer_id)join public.journal invj on invj.journal_id=i.journal_id
 where i.subsidiary_id=sid and w.recognized_at_invoice
 union all
 select 'SP-'||w.payment_withholding_id,'Proveedor',s.company_name,s.tax_id,i.invoice_number,pay.payment_date,'Pago',pay.payment_number,pay.currency_id,pay.exchange_rate,
 w.tax_code_id,original.calculation_base,round(original.base_amount*w.withholding_amount/nullif(original.withholding_amount,0),6),original.rate_percentage,w.withholding_amount,w.liability_account_id,pay.journal_id,i.journal_id
 from public.supplier_payment_withholding w join public.supplier_payment pay using(payment_id)join public.supplier_invoice i on i.invoice_id=w.invoice_id
 join public.supplier_invoice_withholding original on original.invoice_withholding_id=w.invoice_withholding_id and original.invoice_id=i.invoice_id and original.tax_code_id=w.tax_code_id
 join public.suppliers s on s.supplier_id=i.supplier_id
 join public.journal pj on pj.journal_id=pay.journal_id and pj.transaction_id=pay.transaction_id and pj.subsidiary_id=sid
 where i.subsidiary_id=sid and pay.supplier_id=i.supplier_id and pay.currency_id=i.currency_id and not original.recognized_at_invoice
 union all
 select 'CP-'||w.payment_withholding_id,'Cliente',s.company_name,s.tax_id,i.invoice_number,pay.payment_date,'Cobro',pay.payment_number,pay.currency_id,pay.exchange_rate,
 w.tax_code_id,original.calculation_base,round(original.base_amount*w.withholding_amount/nullif(original.withholding_amount,0),6),original.rate_percentage,w.withholding_amount,w.asset_account_id,pay.journal_id,i.journal_id
 from public.customer_payment_withholding w join public.customer_payment pay using(payment_id)join public.invoice i on i.invoice_id=w.invoice_id
 join public.sales_invoice_withholding original on original.invoice_withholding_id=w.invoice_withholding_id and original.invoice_id=i.invoice_id and original.tax_code_id=w.tax_code_id
 join public.customers s on s.customer_id=i.customer_id
 join public.journal pj on pj.journal_id=pay.journal_id and pj.transaction_id=pay.transaction_id and pj.subsidiary_id=sid
 where i.subsidiary_id=sid and pay.customer_id=i.customer_id and pay.currency_id=i.currency_id and not original.recognized_at_invoice
 ),filtered as(
 select e.*,c.currency_code as currency,t.code_name as tax_code,tt.type_name as tax_type,a.account_number,a.account_name,j.journal_number,
 round(e.withholding_amount*e.exchange_rate,6) as local_amount
 from events e join public.currencies c using(currency_id)join public.tax_codes t using(tax_code_id)join public.tax_types tt on tt.tax_type_id=t.tax_type_id
 join public.chart_accounts a on a.account_id=e.account_id join public.journal j on j.journal_id=e.journal_id
 join public.journal source on source.journal_id=e.source_journal
 where e.date between date_from and date_to and e.withholding_amount>0 and j.subsidiary_id=sid and source.subsidiary_id=sid
 and j.status='CONTABILIZADO' and source.status='CONTABILIZADO'
 and not exists(select 1 from public.journal r where r.reversed_from_journal_id in(j.journal_id,source.journal_id))
 and(coalesce(p->>'partyType','ALL')='ALL' or e.party_type=p->>'partyType')
 and(nullif(p->>'taxTypeId','')is null or tt.tax_type_id=(p->>'taxTypeId')::bigint)
 and(nullif(p->>'taxCodeId','')is null or e.tax_code_id=(p->>'taxCodeId')::bigint)
 and(nullif(p->>'currencyId','')is null or e.currency_id=(p->>'currencyId')::bigint)
 order by e.party_type,tt.type_name,t.code_name,e.date,e.id limit 20001)
 select coalesce(jsonb_agg(to_jsonb(f)order by party_type,tax_type,tax_code,date,id),'[]')into result from filtered f;
 if jsonb_array_length(result)>20000 then raise exception using errcode='22023',message='El reporte supera 20.000 movimientos. Reduzca el período o los filtros.';end if;
 return jsonb_build_object('company',(select name from public.subsidiaries where subsidiary_id=sid),
 'localCurrency',(select c.currency_code from public.subsidiaries s join public.currencies c using(currency_id)where s.subsidiary_id=sid),
 'dateFrom',date_from,'dateTo',date_to,'rows',result);
end$$;
revoke all on function public.withholding_report_options(),public.run_withholding_report(jsonb)from public,anon,authenticated,service_role;
grant execute on function public.withholding_report_options(),public.run_withholding_report(jsonb)to authenticated;
notify pgrst,'reload schema';

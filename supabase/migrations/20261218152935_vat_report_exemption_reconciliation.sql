set local lock_timeout='5s';set local statement_timeout='60s';
create schema vat_declaration_private;
revoke all on schema vat_declaration_private from public,anon,authenticated,service_role;
create function vat_declaration_private.enrich(report jsonb,sid bigint)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare item jsonb;snap jsonb;details jsonb:='[]';groups jsonb:='[]';head jsonb;g record;ex numeric;before_tax numeric;fx numeric;sgn numeric;classification text;side text;summary jsonb:=report->'summary';warnings jsonb:=coalesce(report#>'{summary,warnings}','[]');
 sales_taxable numeric;full_base numeric;partial_base numeric;exempt_tax numeric;gross_tax numeric;tax_diff numeric;base_diff numeric;ledger_tax numeric;book bigint;auth jsonb;auth_count integer;gross_original numeric;exempt_original numeric;
begin
 for item in select value from jsonb_array_elements(coalesce(report->'details','[]'))loop
  ex:=0;snap:=null;fx:=coalesce((item->>'exchangeRate')::numeric,1);sgn:=case when(item->>'originalBase')::numeric<0 then -1 else 1 end;
  if item->>'side'='SALES'and coalesce((item->>'taxReportable')::boolean,false)and(item->>'taxRate')::numeric>0 then
   if item->>'documentType'='INVOICE'then
    select l.cr_tax_snapshot into snap from public.sales_invoice_line l join public.invoice i using(invoice_id)
     where l.line_id=(item->>'sourceLineId')::bigint and i.invoice_id=(item->>'documentId')::bigint and i.subsidiary_id=sid;
   elsif item->>'documentType'in('CREDIT_NOTE','DEBIT_NOTE')then
    select count(distinct((original.cr_tax_snapshot->'authorization')-'montoExoneracion')),(jsonb_agg((original.cr_tax_snapshot->'authorization')-'montoExoneracion'))->0 into auth_count,auth
    from public.sales_note_line n
    left join public.credit_note cn on n.note_kind='CREDIT'and cn.cn_id=n.note_id
    left join public.debit_note dn on n.note_kind='DEBIT'and dn.dn_id=n.note_id
    join public.invoice i on i.invoice_id=coalesce(cn.invoice_id,dn.invoice_id)and i.subsidiary_id=sid
    join public.sales_invoice_line original on original.invoice_id=i.invoice_id and original.product_id=n.product_id and original.tax_code_id=n.tax_code_id and original.tax_rate=n.tax_rate
    where n.line_id=(item->>'sourceLineId')::bigint and n.note_id=(item->>'documentId')::bigint
     and n.note_kind=case when item->>'documentType'='CREDIT_NOTE'then'CREDIT'else'DEBIT'end
     and jsonb_typeof(original.cr_tax_snapshot->'authorization')='object';
    if auth_count=1 then
     gross_original:=round(abs((item->>'originalBase')::numeric)*(item->>'taxRate')::numeric/100,5);
     exempt_original:=round(abs((item->>'originalBase')::numeric)*least((item->>'taxRate')::numeric,(auth->>'tarifaExonerada')::numeric)/100,5);
     snap:=jsonb_build_object('grossTax',gross_original,'exemptTax',exempt_original,'netTax',gross_original-exempt_original,'authorization',auth);
    elsif auth_count>1 then warnings:=warnings||jsonb_build_array('La nota '||(item->>'documentNumber')||' requiere revisar la autorización de exoneración de sus líneas originales.');end if;
   end if;
   if jsonb_typeof(snap->'authorization')='object'and(snap->>'exemptTax')::numeric>0 then
    if abs(abs((item->>'originalTax')::numeric)-(snap->>'netTax')::numeric)<=.00001 then ex:=sgn*(snap->>'exemptTax')::numeric*fx;
    else warnings:=warnings||jsonb_build_array('La exoneración guardada no coincide con el impuesto de '||(item->>'documentNumber')||'. Revise el documento.');end if;
   end if;
  end if;
  classification:=item->>'classification';
  if ex<>0 then classification:=case when abs((item->>'taxAmount')::numeric)<=.000001 then 'EXONERATED'else 'PARTIAL_EXONERATION'end;end if;
  before_tax:=case when coalesce((item->>'taxReportable')::boolean,false)and(item->>'taxRate')::numeric>0
   then case when ex<>0 then sgn*(snap->>'grossTax')::numeric*fx else round((item->>'originalBase')::numeric*(item->>'taxRate')::numeric/100,5)*fx end
   else(item->>'taxAmount')::numeric end;
  item:=item||jsonb_build_object('classification',classification,'taxBeforeExemption',before_tax,'taxExonerated',ex,
   'exemptionNumber',case when ex<>0 then snap#>>'{authorization,numeroDocumento}'end,
   'key',case when ex<>0 then(item->>'key')||':'||classification else item->>'key'end,
   'taxDescription',case when ex<>0 then case classification when'EXONERATED'then'Exoneración total · 'else'Exoneración parcial · 'end||coalesce(item->>'taxDescription','')else item->>'taxDescription'end);
  details:=details||jsonb_build_array(item);
 end loop;
 foreach side in array array['SALES','PURCHASES']loop
  groups:='[]';
  for g in select x->>'key'key,jsonb_agg(x)items,sum((x->>'baseAmount')::numeric)base,sum((x->>'taxAmount')::numeric)tax,
   sum((x->>'grossAmount')::numeric)gross,sum((x->>'excludedTaxAmount')::numeric)excluded,
   sum((x->>'taxBeforeExemption')::numeric)before_tax,sum((x->>'taxExonerated')::numeric)exonerated,
   coalesce(sum((x->>'baseAmount')::numeric)filter(where x->>'documentType'<>'INVOICE'),0)adjustment_base,
   coalesce(sum((x->>'taxAmount')::numeric)filter(where x->>'documentType'<>'INVOICE'),0)adjustment_tax,
   count(distinct(x->>'documentType',x->>'documentId'))documents,count(*)lines
   from jsonb_array_elements(details)x where x->>'side'=side group by x->>'key'order by max((x->>'taxRate')::numeric)desc,x->>'key'
  loop
   head:=g.items->0;
   groups:=groups||jsonb_build_array(head||jsonb_build_object('rate',(head->>'taxRate')::numeric,'description',head->>'taxDescription','baseAmount',g.base,'taxAmount',g.tax,'grossAmount',g.gross,'excludedTaxAmount',g.excluded,'taxBeforeExemption',g.before_tax,'taxExonerated',g.exonerated,'adjustmentBaseAmount',g.adjustment_base,'adjustmentAmount',g.adjustment_tax,'documentCount',g.documents,'lineCount',g.lines));
  end loop;
  report:=jsonb_set(report,array[case when side='SALES'then'sales'else'purchases'end,'rows'],groups);
 end loop;
 select coalesce(sum((x->>'baseAmount')::numeric)filter(where coalesce((x->>'taxReportable')::boolean,false)and(x->>'taxRate')::numeric>0 and x->>'classification'<>'EXONERATED'),0),
  coalesce(sum((x->>'baseAmount')::numeric)filter(where x->>'classification'='EXONERATED'),0),
  coalesce(sum((x->>'baseAmount')::numeric)filter(where x->>'classification'='PARTIAL_EXONERATION'),0),
  coalesce(sum((x->>'taxExonerated')::numeric),0),coalesce(sum((x->>'taxBeforeExemption')::numeric),0)
 into sales_taxable,full_base,partial_base,exempt_tax,gross_tax from jsonb_array_elements(details)x where x->>'side'='SALES';
 tax_diff:=gross_tax-exempt_tax-coalesce((summary->>'salesTax')::numeric,0);
 base_diff:=coalesce((summary->>'salesBase')::numeric,0)-sales_taxable-full_base-coalesce((summary->>'salesExemptBase')::numeric,0)-coalesce((summary->>'salesNonSubjectBase')::numeric,0)-coalesce((summary->>'salesZeroRateBase')::numeric,0)-coalesce((summary->>'salesUnclassifiedBase')::numeric,0);
 select accounting_book_id into book from public.accounting_books where subsidiary_id=sid and is_active order by is_primary desc nulls last,accounting_book_id limit 1;
 select coalesce(sum(impact.credit_amount-impact.debit_amount),0)into ledger_tax from(
  select distinct j.transaction_id,tt.liability_account_id account_id from jsonb_array_elements(details)x
  join public.journal j on j.journal_id=(x->>'journalId')::bigint and j.subsidiary_id=sid
  join public.tax_codes tc on tc.tax_code_id=(x->>'taxCodeId')::bigint join public.tax_types tt using(tax_type_id)
  where x->>'side'='SALES'and coalesce((x->>'taxReportable')::boolean,false)
 )scope join public.gl_impact impact on impact.transaction_id=scope.transaction_id and impact.account_id=scope.account_id and impact.accounting_book_id=book;
 if abs(tax_diff)>.01 then warnings:=warnings||jsonb_build_array('El IVA calculado menos el exonerado difiere del débito fiscal. Revise los documentos sin autorización o con importes distintos.');end if;
 if abs(base_diff)>.01 then warnings:=warnings||jsonb_build_array('El desglose de bases de venta presenta diferencias. Revise la clasificación fiscal.');end if;
 if book is not null and abs(ledger_tax-coalesce((summary->>'salesTax')::numeric,0))>.01 then warnings:=warnings||jsonb_build_array('El débito fiscal difiere del Mayor de las cuentas de impuesto configuradas. Revise cuentas, notas y ajustes del período.');end if;
 summary:=summary||jsonb_build_object('salesTaxableBase',sales_taxable,'salesExoneratedBase',full_base,'salesPartiallyExoneratedBase',partial_base,
  'salesBaseWithoutExoneration',sales_taxable-partial_base,'salesTaxBeforeExemption',gross_tax,'salesExoneratedTax',exempt_tax,
  'salesTaxReconciliationDifference',tax_diff,'salesBaseReconciliationDifference',base_diff,
  'salesLedgerTax',case when book is not null then ledger_tax end,'salesLedgerTaxDifference',case when book is not null then coalesce((summary->>'salesTax')::numeric,0)-ledger_tax end,'warnings',warnings);
 return report||jsonb_build_object('summary',summary,'details',details);
end$$;
revoke all on function vat_declaration_private.enrich(jsonb,bigint)from public,anon,authenticated,service_role;
alter function public.run_vat_declaration_report(jsonb)rename to run_before_exemptions;
alter function public.run_before_exemptions(jsonb)set schema vat_declaration_private;
revoke all on function vat_declaration_private.run_before_exemptions(jsonb)from public,anon,authenticated,service_role;
create function public.run_vat_declaration_report(p_filters jsonb default '{}')returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare report jsonb;sid bigint;begin
 report:=vat_declaration_private.run_before_exemptions(p_filters);sid:=public.active_subsidiary_id();
 return vat_declaration_private.enrich(report,sid);end$$;
revoke all on function public.run_vat_declaration_report(jsonb)from public,anon,authenticated,service_role;
grant execute on function public.run_vat_declaration_report(jsonb)to authenticated;
notify pgrst,'reload schema';

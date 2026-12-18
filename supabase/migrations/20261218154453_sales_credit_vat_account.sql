CREATE OR REPLACE FUNCTION public.sync_journal_gl_impacts(target_journal_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare j journal%rowtype;book_id bigint;is_sales_credit boolean;
begin
 select * into j from journal where journal_id=target_journal_id; if exists(select 1 from public.invoice where journal_id=target_journal_id and voided_at is not null)then return;end if;
 if not found or j.transaction_id is null then return;end if;
 select accounting_book_id into book_id from accounting_books where subsidiary_id=j.subsidiary_id and is_primary=true and is_active=true order by accounting_book_id limit 1;
 if book_id is null then select accounting_book_id into book_id from accounting_books where subsidiary_id=j.subsidiary_id and is_active=true order by accounting_book_id limit 1;end if;
 if book_id is null then return;end if;
 select exists(select 1 from public."transaction" t join public.transaction_types tt using(transaction_type_id) where t.transaction_id=j.transaction_id and tt.abbreviation='NC_VEN') into is_sales_credit;
 if exists(select 1 from journal_line l join tax_codes tax_code on tax_code.tax_code_id=l.tax_code_id join tax_types tax_type on tax_type.tax_type_id=tax_code.tax_type_id where l.journal_id=j.journal_id and coalesce(l.tax_rate,tax_code.rate_percentage,0)>0 and coalesce(l.sales_tax_net,1)>0 and coalesce(l.note,'') not like 'Retención %' and case when is_sales_credit then tax_type.liability_account_id when l.debit>0 then tax_type.asset_account_id else tax_type.liability_account_id end is null) then raise exception 'El tipo de impuesto seleccionado no tiene configurada la cuenta contable correspondiente.';end if;
 delete from gl_impact where transaction_id=j.transaction_id;
 insert into gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date)
 select j.transaction_id,l.account_id,j.subsidiary_id,j.fiscal_period_id,book_id,l.debit*j.exchange_rate,l.credit*j.exchange_rate,l.debit,l.credit,j.journal_date from journal_line l where l.journal_id=j.journal_id and (l.debit>0 or l.credit>0);
 insert into gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date)
 select j.transaction_id,case when is_sales_credit then tax_type.liability_account_id when l.debit>0 then tax_type.asset_account_id else tax_type.liability_account_id end,j.subsidiary_id,j.fiscal_period_id,book_id,case when l.debit>0 then coalesce(l.sales_tax_net,greatest(l.debit,l.credit)*coalesce(l.tax_rate,tax_code.rate_percentage,0)/100)*j.exchange_rate else 0 end,case when l.credit>0 then coalesce(l.sales_tax_net,greatest(l.debit,l.credit)*coalesce(l.tax_rate,tax_code.rate_percentage,0)/100)*j.exchange_rate else 0 end,case when l.debit>0 then coalesce(l.sales_tax_net,greatest(l.debit,l.credit)*coalesce(l.tax_rate,tax_code.rate_percentage,0)/100) else 0 end,case when l.credit>0 then coalesce(l.sales_tax_net,greatest(l.debit,l.credit)*coalesce(l.tax_rate,tax_code.rate_percentage,0)/100) else 0 end,j.journal_date
 from journal_line l join tax_codes tax_code on tax_code.tax_code_id=l.tax_code_id join tax_types tax_type on tax_type.tax_type_id=tax_code.tax_type_id
 where l.journal_id=j.journal_id and coalesce(l.tax_rate,tax_code.rate_percentage,0)>0 and coalesce(l.sales_tax_net,1)>0 and coalesce(l.note,'') not like 'Retención %' and case when is_sales_credit then tax_type.liability_account_id when l.debit>0 then tax_type.asset_account_id else tax_type.liability_account_id end is not null;
  -- Preserve customer-receipt original units across every GL rebuild.
  update public.gl_impact g
  set credit_fx=round(l.credit_fx/l.historical_exchange_rate,6),
      original_currency_id=l.original_currency_id
  from public.journal_line l
  where l.journal_id=j.journal_id
    and exists(select 1 from public.customer_payment cp where cp.journal_id=j.journal_id and cp.transaction_id=j.transaction_id)
    and l.note like 'Liquidación CxC a tasa histórica · %'
    and l.historical_exchange_rate>0 and l.original_currency_id is not null
    and l.credit>0 and l.debit=0
    and g.transaction_id=j.transaction_id and g.account_id=l.account_id
    and g.debit_amount=0 and abs(g.credit_amount-l.credit*j.exchange_rate)<0.000001;
  update public.gl_impact g set debit_fx=0,credit_fx=0
  from public.journal_line l
  where l.journal_id=j.journal_id
    and exists(select 1 from public.customer_payment cp where cp.journal_id=j.journal_id and cp.transaction_id=j.transaction_id)
    and l.note like 'Diferencial cambiario realizado · Cobro %'
    and g.transaction_id=j.transaction_id and g.account_id=l.account_id
    and abs(g.debit_amount-l.debit*j.exchange_rate)<0.000001
    and abs(g.credit_amount-l.credit*j.exchange_rate)<0.000001;

end$function$;
-- Accounting correction only: preserve source documents and every GL row identity.
create table if not exists sales_note_private.vat_account_reclassifications(
 gl_impact_id bigint primary key, cn_number text not null,
 before_values jsonb not null, after_values jsonb not null,
 reason text not null, recorded_at timestamptz not null default clock_timestamp()
);
alter table sales_note_private.vat_account_reclassifications enable row level security;
revoke all on sales_note_private.vat_account_reclassifications from public,anon,authenticated;
do $repair$
declare r record; g public.gl_impact%rowtype; repaired public.gl_impact%rowtype;
 target_account bigint; found_count integer:=0;
begin
 for r in
 select n.cn_number,n.journal_id,n.transaction_id,j.subsidiary_id,
 v.tax_amount,fp.is_closed,fp.ar_closed,fp.gl_closed
 from (values
 ('NC_VEN-00000001-CRI-GBS',130::numeric),
 ('NC_VEN-00000002-CRI-GBS',65::numeric),
 ('NC_VEN-00000003-CRI-GBS',13::numeric))v(number,tax_amount)
 join public.credit_note n on n.cn_number=v.number
 join public.journal j on j.journal_id=n.journal_id
 join public.fiscal_periods fp on fp.fiscal_period_id=j.fiscal_period_id
 order by n.cn_number for update of n,j
 loop
  found_count:=found_count+1;
  if r.is_closed or r.ar_closed or r.gl_closed then raise exception 'Closed period: %',r.cn_number;end if;
  select distinct tt.liability_account_id into strict target_account
  from public.journal_line l join public.tax_codes tc using(tax_code_id)
  join public.tax_types tt using(tax_type_id)
  join public.chart_accounts a on a.account_id=tt.liability_account_id
  where l.journal_id=r.journal_id and a.account_number='215001';
  select gi.* into strict g from public.gl_impact gi
  join public.chart_accounts a using(account_id)
  where gi.transaction_id=r.transaction_id and gi.subsidiary_id=r.subsidiary_id
  and a.account_number='117001' and gi.debit_amount=r.tax_amount and gi.credit_amount=0
  for update of gi;
  if (select sum(debit_amount-credit_amount) from public.gl_impact where transaction_id=r.transaction_id)<>0
  then raise exception 'Unbalanced journal: %',r.cn_number;end if;
  update public.gl_impact set account_id=target_account where gl_impact_id=g.gl_impact_id returning * into repaired;
  insert into sales_note_private.vat_account_reclassifications values(
  g.gl_impact_id,r.cn_number,to_jsonb(g),to_jsonb(repaired),
  'Authorized correction: sales credit note reverses output VAT, preserving source document, amounts and GL identity.',clock_timestamp());
 end loop;
 if found_count<>3 then raise exception 'Expected exactly three sales credit notes, found %',found_count;end if;
end
$repair$;

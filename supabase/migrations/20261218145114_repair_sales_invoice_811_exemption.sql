set local lock_timeout='5s';set local statement_timeout='60s';
create table sales_invoice_private.cr_exemption_repairs(
 invoice_id bigint primary key references public.invoice,reason text not null,before_values jsonb not null,after_values jsonb not null,created_at timestamptz not null default now()
);
alter table sales_invoice_private.cr_exemption_repairs enable row level security;
revoke all on sales_invoice_private.cr_exemption_repairs from public,anon,authenticated,service_role;

-- Only the unissued test invoice reported by the user is repaired. Accepted documents are preserved.
do $repair$declare i public.invoice;l public.sales_invoice_line;ex jsonb;previous jsonb;updated jsonb;ar_line bigint;sales_line bigint;begin
 select *into i from public.invoice where invoice_id=811 and subsidiary_id=29 and invoice_number='FAC-00000005-CRI-GBS';
 if not found then return;end if;
 lock table gentia_fe_cr.documents in share row exclusive mode;
 perform 1 from public."transaction"where transaction_id=i.transaction_id for update;
 perform 1 from public.journal where journal_id=i.journal_id for update;
 select *into i from public.invoice where invoice_id=811 for update;
 if i.total_amount<>565 or i.tax_total<>65 or i.subtotal_amount<>500 or i.receivable_amount<>565 or i.withholding_total<>0 or i.autorent_total_amount<>0 or i.voided_at is not null or i.is_opening_balance or i.opening_run_id is not null or i.so_id is not null or i.sales_delivery_document_id is not null
  or exists(select 1 from public.customer_payment_application where invoice_id=i.invoice_id)
  or exists(select 1 from public.credit_note where invoice_id=i.invoice_id)or exists(select 1 from public.debit_note where invoice_id=i.invoice_id)
  or exists(select 1 from public.sales_invoice_withholding where invoice_id=i.invoice_id)
  or exists(select 1 from gentia_fe_cr.documents where subsidiary_id=i.subsidiary_id and source_kind='sale'and source_id=i.invoice_id)
  or exists(select 1 from public.journal where reversed_from_journal_id=i.journal_id)
  or not exists(select 1 from public.journal where journal_id=i.journal_id and status='CONTABILIZADO'and transaction_id=i.transaction_id)
  or not exists(select 1 from public.fiscal_periods where fiscal_period_id=i.fiscal_period_id and not is_closed and not coalesce(gl_closed,false)and not coalesce(ar_closed,false))
 then raise exception 'La factura 811 cambió de estado o importes; no se modifica automáticamente.';end if;
 if(select count(*)from public.sales_invoice_line where invoice_id=i.invoice_id)<>1 or(select count(*)from public.journal_line where journal_id=i.journal_id)<>2 then raise exception 'El detalle de la factura 811 requiere revisión.';end if;
 select *into l from public.sales_invoice_line where invoice_id=i.invoice_id;
 ex:=sales_invoice_private.cr_exemption_for_line(i.subsidiary_id,i.customer_id,i.invoice_date,to_jsonb(l));
 if l.amount<>500 or l.tax_rate<>13 or l.tax_amount<>65 or ex is null or(ex->>'netTax')::numeric is distinct from 0 or(ex->>'exemptTax')::numeric is distinct from 65 or jsonb_typeof(ex->'authorization')is distinct from 'object' then raise exception 'La autorización de la factura 811 requiere revisión.';end if;
 select journal_line_id into ar_line from public.journal_line where journal_id=i.journal_id and account_id=i.receivable_account_id and debit=565 and credit=0;
 select journal_line_id into sales_line from public.journal_line where journal_id=i.journal_id and account_id=l.account_id and credit=500 and debit=0 and tax_code_id=l.tax_code_id;
 if ar_line is null or sales_line is null then raise exception 'El asiento de la factura 811 requiere revisión.';end if;
 previous:=jsonb_build_object('invoice',to_jsonb(i),'lines',(select jsonb_agg(to_jsonb(x))from public.sales_invoice_line x where invoice_id=i.invoice_id),'journalLines',(select jsonb_agg(to_jsonb(x))from public.journal_line x where journal_id=i.journal_id),'ledger',(select jsonb_agg(to_jsonb(x))from public.gl_impact x where transaction_id=i.transaction_id));
 update public.sales_invoice_line set cr_tax_snapshot=ex,tax_amount=0,gross_amount=500 where line_id=l.line_id;
 update public.journal_line set sales_tax_net=0,gross_amount=500 where journal_line_id=sales_line;
 update public.journal_line set debit=500,debit_fx=500*i.exchange_rate where journal_line_id=ar_line;
 update public.invoice set tax_total=0,total_amount=500,receivable_amount=500 where invoice_id=i.invoice_id;
 update public."transaction"set total_amount=500 where transaction_id=i.transaction_id;
 update public.journal set total_debit=500,total_credit=500 where journal_id=i.journal_id;
 perform public.sync_journal_gl_impacts(i.journal_id);
 if abs(coalesce((select sum(debit_amount-credit_amount)from public.gl_impact where transaction_id=i.transaction_id),1))>.000001 or coalesce((select sum(debit_amount)from public.gl_impact where transaction_id=i.transaction_id),-1)<>500*i.exchange_rate then raise exception 'La corrección no produjo un Mayor balanceado.';end if;
 updated:=jsonb_build_object('invoice',(select to_jsonb(x)from public.invoice x where invoice_id=i.invoice_id),'lines',(select jsonb_agg(to_jsonb(x))from public.sales_invoice_line x where invoice_id=i.invoice_id),'journalLines',(select jsonb_agg(to_jsonb(x))from public.journal_line x where journal_id=i.journal_id),'ledger',(select jsonb_agg(to_jsonb(x))from public.gl_impact x where transaction_id=i.transaction_id));
 insert into sales_invoice_private.cr_exemption_repairs values(i.invoice_id,'Corrección solicitada: la exoneración se aplicaba en el comprobante electrónico pero no en la factura ni en el Mayor.',previous,updated,now());
end $repair$;

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {setupSalesInvoiceSecurity} from './fixtures/setup-sales-invoice-security.mjs';

test('invoice edit context resolves the document identifier and retains electronic history restrictions',async t=>{
  const db=new PGlite();t.after(()=>db.close());await setupSalesInvoiceSecurity(db);
  await db.exec(`create schema gentia_fe_cr;create table gentia_fe_cr.documents(id bigint primary key,subsidiary_id bigint,source_kind text,source_id bigint);
    do $fixture$ declare d text:=pg_get_functiondef('sales_invoice_private.editable(bigint)'::regprocedure);begin
    d:=replace(d,'perform sales_invoice_private.period(i.fiscal_period_id,i.invoice_date);',
    'if exists(select 1 from gentia_fe_cr.documents where subsidiary_id=sid and source_kind=''sale''and source_id=id)then raise exception using errcode=''55000'',message=''Electronic history protected'';end if; perform sales_invoice_private.period(i.fiscal_period_id,i.invoice_date);');execute d;end $fixture$;
    insert into user_role_sessions values('fixture',1,1);insert into user_company_sessions values('fixture',1,1);
    select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","session_id":"fixture"}',false);
    set role authenticated;`);
  const payload={invoice_number:'AUTO',customer_id:900,payment_term_id:1,invoice_date:'2026-10-15',fiscal_period_id:10,currency_id:1,exchange_rate:1,memo:'Synthetic edit',lines:[{product_id:1,quantity:2,unit_price:50,tax_rate:0,service_country_id:1,service_month:'2026-10'}],supports:[]};
  const id=(await db.query('select save_sales_invoice($1,null) d',[payload])).rows[0].d.invoiceId;
  const migration=await readFile(new URL('../supabase/migrations/20261228183513_fix_sales_invoice_edit_document_reference.sql',import.meta.url),'utf8');
  await db.exec('reset role;begin');await db.exec(migration);await db.exec('commit;set role authenticated');
  const ctx=(await db.query("select sales_invoice_context($1,'edit') d",[id])).rows[0].d;
  assert.equal(ctx.invoices[0].invoice_id,id);assert.equal(ctx.invoiceLines.length,1);
  await db.exec('reset role');
  // An unrelated document with the same primary key must not block this invoice.
  await db.query("insert into gentia_fe_cr.documents values($1,1,'sale',$2)",[id,id+10000]);
  await db.exec('set role authenticated');await db.query("select sales_invoice_context($1,'edit')",[id]);
  await db.exec('reset role');await db.query("insert into gentia_fe_cr.documents values($1,1,'sale',$2)",[id+10000,id]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query("select sales_invoice_context($1,'edit')",[id]),error=>error.code==='55000');
});

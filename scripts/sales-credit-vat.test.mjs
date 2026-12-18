import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=await readFile('supabase/migrations/20261218154453_sales_credit_vat_account.sql','utf8');
async function setup(){const db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create schema sales_note_private;
 create table journal(journal_id bigint,transaction_id bigint,subsidiary_id bigint,fiscal_period_id bigint,exchange_rate numeric,journal_date date);
 create table invoice(journal_id bigint,voided_at timestamptz);
 create table accounting_books(accounting_book_id bigint,subsidiary_id bigint,is_primary boolean,is_active boolean);
 create table transaction_types(transaction_type_id bigint,abbreviation text);
 create table "transaction"(transaction_id bigint,transaction_type_id bigint);
 create table journal_line(journal_id bigint,account_id bigint,debit numeric,credit numeric,tax_code_id bigint,tax_rate numeric,sales_tax_net numeric,note text,credit_fx numeric,historical_exchange_rate numeric,original_currency_id bigint);
 create table tax_codes(tax_code_id bigint,tax_type_id bigint,rate_percentage numeric);
 create table tax_types(tax_type_id bigint,asset_account_id bigint,liability_account_id bigint);
 create table gl_impact(gl_impact_id bigint generated always as identity primary key,transaction_id bigint,account_id bigint,subsidiary_id bigint,fiscal_period_id bigint,accounting_book_id bigint,debit_amount numeric,credit_amount numeric,debit_fx numeric,credit_fx numeric,posting_date date,original_currency_id bigint);
 create table customer_payment(journal_id bigint,transaction_id bigint);
 create table chart_accounts(account_id bigint,account_number text);
 create table credit_note(cn_number text,journal_id bigint,transaction_id bigint);
 create table fiscal_periods(fiscal_period_id bigint,is_closed boolean,ar_closed boolean,gl_closed boolean);
 insert into fiscal_periods values(1,false,false,false);
 insert into accounting_books values(1,1,true,true);
 insert into transaction_types values(1,'NC_VEN'),(2,'FAC_VEN'),(3,'FAC_COM');
 insert into tax_types values(1,28,96);insert into tax_codes values(1,1,13);
 insert into chart_accounts values(28,'117001'),(96,'215001');
 insert into journal select v,v,1,1,1,'2026-12-08' from generate_series(1,3)v;
 insert into "transaction" select v,1 from generate_series(1,3)v;
 insert into credit_note select 'NC_VEN-0000000'||v||'-CRI-GBS',v,v from generate_series(1,3)v;
 insert into journal_line(journal_id,account_id,debit,credit,tax_code_id,tax_rate)values(1,152,1000,0,1,13),(2,152,500,0,1,13),(3,152,100,0,1,13);
 insert into gl_impact(transaction_id,account_id,subsidiary_id,debit_amount,credit_amount) values(1,28,1,130,0),(2,28,1,65,0),(3,28,1,13,0),(1,11,1,0,130),(2,11,1,0,65),(3,11,1,0,13);
 `);return db;}
test('reclassification keeps GL identities and records exact before/after values',async()=>{const db=await setup();try{const before=(await db.query('select *from gl_impact order by gl_impact_id')).rows;await db.exec(migration);const after=(await db.query('select *from gl_impact order by gl_impact_id')).rows;assert.deepEqual(after,before.map(r=>({...r,account_id:r.account_id===28?96:r.account_id})));const audit=(await db.query('select *from sales_note_private.vat_account_reclassifications')).rows;assert.equal(audit.length,3);assert.equal(audit.reduce((s,r)=>s+Number(r.before_values.debit_amount),0),208);assert.equal((await db.query('select count(*) n from credit_note')).rows[0].n,3);}finally{await db.close();}});
test('credit reversals use output VAT; normal sales and purchases retain their accounts and FX',async()=>{const db=await setup();try{await db.exec(migration);for(const [type,dr,cr,account]of [[1,100,0,96],[2,0,100,96],[3,100,0,28]]){await db.query('update "transaction" set transaction_type_id=$1 where transaction_id=1',[type]);await db.query('update journal_line set debit=$1,credit=$2 where journal_id=1',[dr,cr]);await db.exec('update journal set exchange_rate=2 where journal_id=1;select sync_journal_gl_impacts(1)');const tax=(await db.query('select *from gl_impact where transaction_id=1 and account_id=$1',[account])).rows;assert.equal(tax.length,1);assert.equal(Number(tax[0].debit_amount)+Number(tax[0].credit_amount),26);assert.equal(Number(tax[0].debit_fx)+Number(tax[0].credit_fx),13);}await db.exec('update "transaction" set transaction_type_id=1;update tax_types set asset_account_id=null;select sync_journal_gl_impacts(1)');await db.exec('update tax_types set liability_account_id=null');await assert.rejects(db.exec('select sync_journal_gl_impacts(1)'),/cuenta contable/);}finally{await db.close();}});
test('closed periods reject historical reclassification',async()=>{const db=await setup();try{await db.exec('update fiscal_periods set gl_closed=true');await assert.rejects(db.exec(migration),/Closed period/);}finally{await db.close();}});


import test from 'node:test';import assert from 'node:assert/strict';import {readFile}from'node:fs/promises';import {PGlite}from'@electric-sql/pglite';
test('eliminación de factura: Administrador, revisión, apertura, dependencias y contabilidad completa',{timeout:120000},async()=>{
const db=new PGlite();try{await db.exec(`
create role anon;create role authenticated;create role service_role;create schema asset_posting_private;create schema supplier_invoice_private;
create function app_is_admin()returns boolean language sql as $$select coalesce(current_setting('test.admin',true),'yes')='yes'$$;
create function asset_posting_private.identity()returns bigint language sql as $$select 14::bigint$$;
create table fiscal_periods(fiscal_period_id bigint primary key,subsidiary_id bigint,start_date date,end_date date,is_closed boolean,gl_closed boolean,ap_closed boolean,is_inactive boolean);insert into fiscal_periods values(181,14,'2026-11-01','2026-11-30',false,false,false,false);
create table transaction_types(transaction_type_id bigint primary key,abbreviation text);insert into transaction_types values(1,'FAC_PRO');
create table "transaction"(transaction_id bigint primary key,subsidiary_id bigint,transaction_type_id bigint references transaction_types,currency_id bigint,fiscal_period_id bigint,tran_date date,exchange_rate numeric);
create table journal(journal_id bigint primary key,transaction_id bigint references "transaction",subsidiary_id bigint,journal_type text,status text,currency_id bigint,fiscal_period_id bigint,journal_date date,exchange_rate numeric,reversed_from_journal_id bigint references journal);
create table supplier_invoice(invoice_id bigint primary key,invoice_number text,subsidiary_id bigint,transaction_id bigint references "transaction",journal_id bigint references journal,is_opening_balance boolean,opening_run_id bigint,opening_balance_line_id bigint,purchase_receipt_document_id bigint,currency_id bigint,fiscal_period_id bigint,invoice_date date,exchange_rate numeric);
insert into "transaction" values(2370,14,1,1,181,'2026-11-25',1);insert into journal values(2130,2370,14,'Factura de proveedor','CONTABILIZADO',1,181,'2026-11-25',1,null);
insert into supplier_invoice values(317,'123',14,2370,2130,false,null,null,null,1,181,'2026-11-25',1),(306,'APERTURA',14,null,null,true,195,19509,null,1,181,'2026-11-25',1);
create table journal_line(journal_line_id bigint primary key,journal_id bigint references journal on delete cascade,amount numeric);insert into journal_line values(1,2130,100),(2,2130,-100);
create table gl_impact(transaction_id bigint references "transaction" on delete cascade,amount numeric);insert into gl_impact values(2370,100),(2370,-100);
create table transaction_line(transaction_id bigint references "transaction");
create table supplier_invoice_line(line_id bigint primary key,invoice_id bigint references supplier_invoice on delete cascade);insert into supplier_invoice_line values(1,317);
create table supplier_invoice_withholding(invoice_withholding_id bigint primary key,invoice_id bigint references supplier_invoice on delete cascade);insert into supplier_invoice_withholding values(1,317);
create table supplier_payment_application(invoice_id bigint references supplier_invoice on delete cascade);
create table supplier_credit_note(invoice_id bigint references supplier_invoice);create table supplier_debit_note(invoice_id bigint references supplier_invoice);create table supplier_payment_withholding(invoice_id bigint references supplier_invoice);
create table solicitudes_pago_lineas(id_factura_proveedor bigint references supplier_invoice);create table treasury_schedule(supplier_invoice_id bigint references supplier_invoice);
create table activos_fijos_propuestas(transaction_id bigint references "transaction",status text);create table external_cascade(invoice_id bigint references supplier_invoice on delete cascade);
create table audit_deleted(invoice_id bigint);create function audit_delete()returns trigger language plpgsql as $$begin insert into audit_deleted values(old.invoice_id);return old;end$$;create trigger audit_delete after delete on supplier_invoice for each row execute function audit_delete();
`);
const original=await readFile('supabase/migrations/20261031152728_secure_supplier_invoices.sql','utf8');for(const name of ['period','editable']){const match=original.match(new RegExp('create function supplier_invoice_private\\.'+name+'\\([\\s\\S]*?end\\$\\$;'));assert.ok(match);await db.exec(match[0]);}
await db.exec(await readFile('supabase/migrations/20261201040000_admin_supplier_invoice_delete.sql','utf8'));
const invoke=async(id,rev=null,confirm=false)=>(await db.query('select admin_supplier_invoice_delete($1,$2,$3) result',[id,rev,confirm])).rows[0].result;
await db.exec("set test.admin='no'");await assert.rejects(invoke(317),/Administrador/);await db.exec("set test.admin='yes'");
await assert.rejects(invoke(306),/apertura/);const check=await invoke(317);assert.match(check.revision,/^[a-f0-9]{32}$/);assert.equal((await db.query('select count(*) n from supplier_invoice')).rows[0].n,2);
await db.exec("update supplier_invoice set invoice_number='changed'where invoice_id=317");await assert.rejects(invoke(317,check.revision,true),/cambió/);
await db.exec('insert into external_cascade values(317)');await assert.rejects(invoke(317),/dependencias/);await db.exec('delete from external_cascade');
await db.exec('insert into supplier_payment_application values(317)');await assert.rejects(invoke(317),/pagos/);await db.exec('delete from supplier_payment_application');
await db.exec('update fiscal_periods set ap_closed=true');await assert.rejects(invoke(317),/abierto/);await db.exec('update fiscal_periods set ap_closed=false');
const latest=await invoke(317);await invoke(317,latest.revision,true);
assert.deepEqual((await db.query('select invoice_id from supplier_invoice')).rows,[{invoice_id:306}]);for(const table of ['journal','journal_line','gl_impact','transaction','supplier_invoice_line','supplier_invoice_withholding'])assert.equal((await db.query('select count(*) n from public."'+table+'"')).rows[0].n,0,table);
assert.deepEqual((await db.query('select *from audit_deleted')).rows,[{invoice_id:317}]);
}finally{await db.close();}});

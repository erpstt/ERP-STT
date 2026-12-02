import {test,before,after}from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';
import {setupPayablesAgingInvoiceType,assumeSecurityUser,deniedSql}from'./fixtures/setup-payables-aging-invoice-type.mjs';
const migration='20261202223512_aging_receivable_control_accounts.sql';let db,beforeFunctions,baseline,financialBefore,financialAfter;const baselines=new Map();
const filters={subsidiaryIds:[1],dateTo:'2026-10-31',bookId:1,page:1,pageSize:250};
async function report(kind='AR',extra={},worker=false){await assumeSecurityUser(db);if(worker)await db.exec('reset role');return(await db.query(`select ${worker?'report_delivery_private.':'public.'}run_aging_report($1,$2)data`,[kind,{...filters,...extra}])).rows[0].data;}
const functions=async()=>(await db.query("select oid::text,proacl::text acl,proowner,proconfig,prosecdef,md5(prosrc)source from pg_proc where oid in('public.run_aging_report_before_original_currency_reconciliation(text,jsonb)'::regprocedure,'report_delivery_private.run_aging_report_before_original_currency_reconciliation(text,jsonb)'::regprocedure,'public.aging_original_currency_breakdown(text,jsonb,boolean)'::regprocedure)order by oid")).rows;
async function financialSnapshot(){await db.exec('reset role');const result={};for(const table of ['invoice','gl_impact','customer_payment','customer_payment_application','journal','journal_line'])result[table]=(await db.query(`select count(*)::int count,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),'[]'::jsonb)::text)hash from public."${table}"t`)).rows[0];return result;}
before(async()=>{
 ({db}=await setupPayablesAgingInvoiceType());await db.exec('reset role;alter table invoice add column receivable_account_id bigint;update invoice set receivable_account_id=401');baseline=await report();for(const kind of ['AR','AP'])for(const mode of ['LOCAL','ORIGINAL'])baselines.set(kind+mode,await report(kind,{agingCurrencyMode:mode}));await db.exec('reset role');beforeFunctions=await functions();
 await db.exec(`insert into chart_accounts(account_id,account_number,account_name,category,account_group_id,nature)values
 (901,'113001','Cuentas por Cobrar Clientes','Activo',40,'Deudora'),(902,'113002','Cuentas por Cobrar Clientes Intercompany','Activo',40,'Deudora'),
 (903,'114001','Estimación Incobrables Cuentas por Cobrar Clientes','Activo',40,'Acreedora'),(904,'115008','Otras Cuentas por Cobrar Diversas','Activo',40,'Deudora'),(905,'212005','Factoraje de Cuentas por Cobrar','Pasivo',30,'Acreedora'),(906,'115003','Cuentas por Cobrar Socios','Activo',40,'Deudora');
 insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,accounting_book_id,debit_fx,credit_fx,original_currency_id)values
 (1,903,'2026-10-01',0,715.24,1,0,715.24,1),(1,904,'2026-10-01',66234.48,0,1,66234.48,0,1),(1,905,'2026-10-01',0,300,1,0,300,1),(1,906,'2026-10-01',500,0,1,500,0,1);`);
 financialBefore=await financialSnapshot();await db.exec('begin;'+await readFile('supabase/migrations/'+migration,'utf8')+'commit;');financialAfter=await financialSnapshot();
});after(()=>db?.close());
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}

test('excluye otras CxC, incobrables, socios y factoraje; preserva documentos y resultados locales, originales y programados',async()=>{
 for(const kind of ['AR','AP'])for(const mode of ['LOCAL','ORIGINAL']){const expected=baselines.get(kind+mode),actual=await report(kind,{agingCurrencyMode:mode});assert.deepEqual(actual,expected);assert.deepEqual(await report(kind,{agingCurrencyMode:mode},true),actual);}
 const actual=await report();assert.deepEqual(actual,baseline);
});
test('movimientos manuales en cuentas comerciales continúan detectándose aun sin una factura asignada',async t=>{
 await tx(t);const initial=(await report()).summary.controlBalance;await db.exec("reset role;insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,accounting_book_id,debit_fx,credit_fx,original_currency_id)values(1,901,'2026-10-10',33,0,1,33,0,1),(1,902,'2026-10-10',17,0,1,17,0,1),(1,901,'2026-11-10',900,0,1,900,0,1),(1,901,'2026-10-10',700,0,2,700,0,1),(2,901,'2026-10-10',800,0,1,800,0,1)");const r=await report();assert.equal(r.summary.controlBalance,initial+50);assert.equal(r.summary.difference,baseline.summary.difference-50);
});
test('la cuenta histórica explícita se conserva aunque cambie de nombre y queda limitada a su subsidiaria',async t=>{
 await tx(t);const first=await report();await db.exec("reset role;update chart_accounts set account_name='Cuenta histórica de cliente'where account_id=401;update invoice set receivable_account_id=null;update invoice set receivable_account_id=401 where subsidiary_id=1");assert.deepEqual(await report(),first);await db.exec('reset role');const ids=(await db.query('select account_id from report_delivery_private.receivable_control_account_ids(2)')).rows.map(r=>r.account_id);assert.ok(!ids.includes(401));assert.ok(ids.includes(901)&&ids.includes(902));
});
test('se conservan documentos, movimientos, propietarios y permisos; el helper no se expone a clientes ni al worker',async t=>{
 await tx(t);assert.deepEqual(financialAfter,financialBefore);
 await db.exec('reset role');const afterFunctions=await functions();for(let i=0;i<beforeFunctions.length;i++)assert.deepEqual({...afterFunctions[i],source:null},{...beforeFunctions[i],source:null});assert.equal(afterFunctions.filter((f,i)=>f.source!==beforeFunctions[i].source).length,3);
 for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query("select has_function_privilege($1,'report_delivery_private.receivable_control_account_ids(bigint)','execute')allowed",[role])).rows[0].allowed,false);await assumeSecurityUser(db);await deniedSql(db,'select *from report_delivery_private.receivable_control_account_ids(1)');
});

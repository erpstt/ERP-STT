import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedA08ReportRuntime}=await import('./fixtures/isolated-a08-report-runtime.mjs');
let runtime,db,fixture,assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql;
before(async()=>{runtime=await isolatedA08ReportRuntime();fixture=await runtime.createDatabase('aging');db=fixture.db;({assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql}=await import('./fixtures/setup-a08-report-operators.mjs'));});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.value;
test('aging operator uses isolated current SQL, empty CWD and no inherited credentials',()=>{
 assert.equal(process.cwd(),runtime.directory);for(const key of Object.keys(process.env))assert.doesNotMatch(key,/^(?:SUPABASE|PGPASSWORD|PGHOST|DATABASE_URL|ERP_TEST_|SMTP_(?!ENABLED))/i);
 assert.equal(process.env.DISABLE_BACKGROUND_JOBS,'true');assert.equal(process.env.EMAIL_NOTIFICATIONS_ENABLED,'false');
});

const base={subsidiaryIds:[1],dateTo:'2026-10-31',bookId:1,page:1,pageSize:250,onlyPending:false};
const report=(kind='AP',mode='ORIGINAL',extra={})=>value('select public.run_aging_report($1,$2) value',[kind,{...base,agingCurrencyMode:mode,...extra}]);
const close=(actual,expected)=>assert.ok(Math.abs(Number(actual)-Number(expected))<0.000001,actual+' != '+expected);
const sum=rows=>rows.reduce((total,row)=>total+Number(row.pending),0);
async function ap({opening=false,payment=true,cross=false}={}){
 await db.exec('reset role');
 await db.exec("insert into suppliers values(71,'SYN-AP-RECON','SYN-TAX','Synthetic isolated AP reconciliation','SYNTHETIC')");
 await db.query("insert into supplier_invoice(invoice_id,invoice_number,invoice_type,supplier_id,subsidiary_id,transaction_id,journal_id,invoice_date,due_date,currency_id,exchange_rate,total_amount,payable_amount,withholding_total,payable_account_id,is_opening_balance,opening_run_id,opening_balance_line_id)values(7101,'SYN-AP-RECON','Factura estándar',71,1,$1,27101,'2026-10-01','2026-10-15',2,2,100,90,10,301,$2,$3,$4)",[opening?null:17101,opening,opening?1:null,opening?7101:null]);
 await db.query('insert into "transaction" values(17101,1,$1,$2,$3,$4,71,null)',['SYN-AP-TX','2026-10-01',opening?1:2,opening?1:2]);
 await db.exec("insert into journal values(27101,17101,1,'SYN-AP-JOURNAL','2026-10-01')");
 await db.query('insert into journal_line values(7101,27101,301,71,null,41,$1)',[opening?7101:null]);
 await db.query("insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id,opening_balance_line_id)values(1,301,'2026-10-01',0,180,17101,1,0,90,$1,$2)",[opening?2:null,opening?7101:null]);
 if(payment){
  await db.query('insert into "transaction" values(17102,1,$1,$2,$3,$4,71,null)',['SYN-AP-PAY','2026-10-20',cross?1:2,cross?3:2]);
  await db.exec("insert into journal values(27102,17102,1,'SYN-AP-PAY-JOURNAL','2026-10-20');insert into journal_line values(7102,27102,301,71,null,41,null)");
  await db.query("insert into supplier_payment values(71,'SYN-AP-PAY',71,17102,$1,$2,$3)",[cross?1:2,cross?3:2,cross?10:20]);
  await db.query("insert into supplier_payment_application(payment_id,invoice_id,application_date,amount)values(71,7101,'2026-10-20',$1)",[cross?10:20]);
  await db.query("insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id)values(1,301,'2026-10-20',$1,0,17102,1,$2,0,null)",[cross?30:40,cross?10:20]);
 }
 await assumeSecurityUser(db);
}
test('single-currency AR retains labelled rows and a zero reconciliation difference',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);const result=await report('AR');
 assert.equal(result.summary.mixedCurrencies,false);assert.equal(result.summary.currencyCode,'USD');assert.equal(result.summary.currencyBreakdown.length,1);
 assert.ok(result.rows.every(row=>row.currency_code==='USD'&&row.currency_name&&row.currency_symbol));close(result.summary.subledger,sum(result.rows));close(result.summary.difference,0);
});
test('ordinary AP uses payable amount, payment history and transaction currency fallback instead of gross invoice value',async t=>{
 await beginIsolatedCase(db,t);await ap();const original=await report('AP','ORIGINAL',{agingEntityId:71}),row=original.rows.find(row=>row.document_id===7101);
 assert.ok(row);close(row.original_amount,90);close(row.applied_amount,20);close(row.pending,70);close(original.summary.subledger,70);close(original.summary.controlBalance,70);close(original.summary.difference,0);
 const local=await report('AP','LOCAL',{agingEntityId:71});close(local.rows[0].applied_amount,40);close(local.summary.subledger,140);close(local.summary.controlBalance,140);close(local.summary.difference,0);
});
test('opening AP preserves its own original currency and historical ledger line without double counting',async t=>{
 await beginIsolatedCase(db,t);await ap({opening:true,payment:false});const original=await report('AP','ORIGINAL',{agingEntityId:71});
 assert.equal(original.rows.length,1);assert.equal(original.rows[0].currency_code,'CRC');close(original.summary.subledger,90);close(original.summary.controlBalance,90);close(original.summary.difference,0);
 const local=await report('AP','LOCAL',{agingEntityId:71});close(local.summary.subledger,180);close(local.summary.controlBalance,180);close(local.summary.difference,0);
});
test('opening AR retains foreign-currency provenance and local historical-rate equivalence',async t=>{
 await beginIsolatedCase(db,t);await db.exec('reset role');
 await db.exec("insert into customers values(75,'SYN-AR-OPEN','SYN-AR-TAX','Synthetic opening AR',null);insert into invoice(invoice_id,invoice_number,customer_id,subsidiary_id,transaction_id,journal_id,invoice_date,due_date,currency_id,exchange_rate,total_amount,receivable_amount,opening_balance_line_id,receivable_account_id)values(7501,'SYN-AR-OPEN',75,1,null,27501,'2026-09-30','2026-10-15',2,2,40,40,7501,401);insert into \"transaction\" values(17501,1,'SYN-AR-OPEN-TX','2026-09-30',1,1,null,75);insert into journal values(27501,17501,1,'SYN-AR-OPEN-JOURNAL','2026-09-30');insert into journal_line values(7501,27501,401,null,75,41,7501);insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id,opening_balance_line_id)values(1,401,'2026-09-30',80,0,17501,1,40,0,2,7501)");
 await assumeSecurityUser(db);const original=await report('AR','ORIGINAL',{agingEntityId:75});assert.equal(original.rows.length,1);assert.equal(original.rows[0].currency_code,'CRC');close(original.summary.subledger,40);close(original.summary.controlBalance,40);close(original.summary.difference,0);
 const local=await report('AR','LOCAL',{agingEntityId:75});close(local.summary.subledger,80);close(local.summary.controlBalance,80);close(local.summary.difference,0);
});
test('mixed currencies keep per-currency subtotals and never add incompatible scalar balances',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);const result=await report();assert.equal(result.summary.mixedCurrencies,true);
 for(const key of ['subledger','controlBalance','difference'])assert.equal(result.summary[key],null);
 const codes=new Set(result.rows.map(row=>row.currency_code));assert.ok(codes.has('USD')&&codes.has('CRC'));
 for(const block of result.summary.currencyBreakdown)close(block.subledger,sum(result.rows.filter(row=>row.currency_code===block.currencyCode)));
});
test('cross-currency applications use payment historical rate and mark original reconciliation unavailable',async t=>{
 await beginIsolatedCase(db,t);await ap({cross:true});const original=await report('AP','ORIGINAL',{agingEntityId:71}),row=original.rows[0];
 close(row.applied_amount,10*3/2);close(row.pending,75);assert.equal(original.summary.reconciliationAvailable,false);assert.equal(original.summary.reconciliationReason,'CROSS_CURRENCY');
 const block=original.summary.currencyBreakdown.find(item=>item.currencyCode==='CRC');assert.ok(block);close(block.subledger,sum(original.rows.filter(item=>item.currency_code==='CRC')));
 if(original.summary.mixedCurrencies)for(const key of ['subledger','controlBalance','difference'])assert.equal(original.summary[key],null);
 const local=await report('AP','LOCAL',{agingEntityId:71});close(local.rows[0].applied_amount,30);close(local.summary.subledger,150);close(local.summary.subledger,sum(local.rows));
});
test('entity and cutoff filters select only their synthetic documents and applicable payments',async t=>{
 await beginIsolatedCase(db,t);await ap();const result=await report('AP','ORIGINAL',{agingEntityId:71,dateTo:'2026-10-10'});assert.equal(result.rows.length,1);assert.ok(result.rows.every(row=>row.entity_id===71));close(result.rows[0].applied_amount,0);close(result.rows[0].pending,90);
});
test('analytical scope does not claim a full-account ledger reconciliation',async t=>{
 await beginIsolatedCase(db,t);await ap();const result=await report('AP','ORIGINAL',{agingEntityId:71,costCenterId:41});
 assert.equal(result.rows.length,1);assert.equal(result.summary.reconciliationAvailable,false);assert.equal(result.summary.controlBalance,null);assert.equal(result.summary.difference,null);
});
test('consolidated public wrapper still explicitly requests local values before USD conversion',async()=>{
 const definition=await value("select pg_get_functiondef('public.run_aging_report(text,jsonb)'::regprocedure) value");assert.match(definition,/agingCurrencyMode'\s*,\s*'LOCAL'/i);
 for(const name of ['public.aging_original_currency_breakdown','public.run_aging_report','report_template_private.enter'])assert.ok(fixture.manifest.some(item=>item.name===name));
});
test('report matrix, company scope, private helpers and anonymous/service callers fail closed',async t=>{
 await beginIsolatedCase(db,t);
 for(const role of ['anon','service_role']){await assumeSqlRole(db,role);await deniedSql(db,"select run_aging_report('AP','{}')");}
 await assumeSecurityUser(db,1,2);await deniedSql(db,"select run_aging_report('AP','{}')");
 await assumeSecurityUser(db);await deniedSql(db,"select report_delivery_private.run_aging_report('AP','{}')");
 await deniedSql(db,"select public.aging_original_currency_breakdown('AP','{}',true)");
 await deniedSql(db,"select run_aging_report('AP',$1)",[{...base,subsidiaryIds:[99]}],'P0001');
 for(const table of ['invoice','supplier_invoice','gl_impact'])await deniedSql(db,'delete from '+table);
});
test('registered-session revocation prevents aging access with otherwise valid company membership',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);assert.ok((await report('AR')).rows.length);
 await db.exec('reset role;update sessions set revoked_at=now() where user_id=1');await assumeSecurityUser(db);await deniedSql(db,"select run_aging_report('AR','{}')");
});

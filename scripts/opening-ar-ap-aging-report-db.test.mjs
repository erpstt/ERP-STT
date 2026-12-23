if(process.argv.length!==2){process.stderr.write('Isolated opening aging tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test,before,after}]=await Promise.all([import('node:assert/strict'),import('node:test')]);
const{isolatedOpeningAgingReport}=await import('./fixtures/setup-opening-ar-ap-aging-report.mjs');let runtime,db;
before(async()=>{runtime=await isolatedOpeningAgingReport();db=runtime.db;});after(async()=>{if(runtime)await runtime.close();});
const base={subsidiaryIds:[1],dateTo:'2026-10-01',agingCurrencyMode:'LOCAL',onlyPending:true,page:1,pageSize:250};
const report=async(kind,extra={})=>(await db.query('select public.run_aging_report($1,$2)value',[kind,{...base,...extra}])).rows[0].value;
const near=(a,b)=>assert.ok(Math.abs(Number(a)-Number(b))<=.005,String(a)+' != '+b);
async function tx(t){await db.exec('reset role;begin');t.after(async()=>{await db.exec('rollback;reset role');runtime.boundary.assertClean();});await runtime.assume();}
async function denied(sql,args=[],code='42501'){await db.exec('savepoint denied');try{await assert.rejects(db.query(sql,args),error=>error.code===code);}finally{await db.exec('rollback to savepoint denied;release savepoint denied');}}
async function openingRows(kind){await db.exec('reset role');const table=kind==='AR'?'invoice':'supplier_invoice',rows=(await db.query('select invoice_id,invoice_date::text issue_date,total_amount,exchange_rate,total_amount*exchange_rate expected_local,opening_balance_line_id from '+table+' where opening_run_id=155 order by invoice_id')).rows;await runtime.assume();return rows;}

for(const[kind,count]of[['AR',55],['AP',4]])test(kind+' preserves every synthetic posted opening document, historical rate, documentary date and exact GL reconciliation',async t=>{
 await tx(t);const expected=await openingRows(kind);assert.equal(expected.length,count);const r=await report(kind),byId=new Map(r.rows.map(row=>[Number(row.document_id),row]));assert.equal(Number(r.total),count);assert.equal(r.rows.length,count);near(r.summary.subledger,r.summary.controlBalance);near(r.summary.difference,0);
 for(const row of expected){const actual=byId.get(Number(row.invoice_id));assert.ok(actual);assert.equal(actual.issue_date,row.issue_date);near(actual.pending,row.expected_local);assert.equal(Number(actual.journal_id),9000);}
 await db.exec('reset role');assert.equal((await db.query('select status from opening_balance_runs where id=155')).rows[0].status,'POSTED');near((await db.query('select sum(debit_amount-credit_amount)value from gl_impact where transaction_id=8000')).rows[0].value,0);assert.equal((await db.query('select count(*)::int n from '+(kind==='AR'?'invoice':'supplier_invoice')+' where opening_run_id=155 and transaction_id is null')).rows[0].n,count);
});

test('accounting cutoff excludes all openings before the shared journal date despite older documentary dates',async t=>{await tx(t);for(const kind of['AR','AP']){const r=await report(kind,{dateTo:'2026-09-30',onlyPending:false});assert.equal(Number(r.total),0);assert.deepEqual(r.rows,[]);near(r.summary.controlBalance,0);}});

for(const[kind,id,entity]of[['AR',9001,60],['AP',9002,20]])test(kind+' ordinary transaction-linked document remains visible at its posting cutoff with original documentary date',async t=>{await tx(t);const before=await report(kind,{agingEntityId:entity});assert.equal(Number(before.total),0);const r=await report(kind,{dateTo:'2026-10-02',agingEntityId:entity,onlyPending:false});assert.equal(Number(r.total),1);assert.equal(Number(r.rows[0].document_id),id);assert.equal(r.rows[0].issue_date,'2026-09-20');near(r.rows[0].pending,150);});

test('opening native amounts remain separate from historical local amounts in ORIGINAL mode for both subledgers',async t=>{await tx(t);for(const kind of['AR','AP']){const expected=await openingRows(kind),r=await report(kind,{agingCurrencyMode:'ORIGINAL'}),byId=new Map(r.rows.map(row=>[Number(row.document_id),row]));assert.equal(r.summary.mixedCurrencies,true);assert.equal(r.summary.currencyBreakdown.length,2);for(const row of expected)near(byId.get(Number(row.invoice_id)).pending,row.total_amount);for(const currency of r.summary.currencyBreakdown)near(currency.difference,0);}});

test('opening AR pagination retains all55 exact source IDs and unchanged full-ledger totals',async t=>{await tx(t);const complete=await report('AR'),all=[];for(let page=1;page<=6;page++){const r=await report('AR',{pageSize:10,page});assert.equal(Number(r.total),55);assert.equal(r.rows.length,page===6?5:10);assert.deepEqual(r.summary,complete.summary);all.push(...r.rows.map(row=>Number(row.document_id)));}assert.equal(new Set(all).size,55);assert.deepEqual(all.sort((a,b)=>a-b),complete.rows.map(row=>Number(row.document_id)).sort((a,b)=>a-b));});

test('shared opening journal book and AP cost-center filters follow each source line instead of any sibling line',async t=>{
 await tx(t);assert.deepEqual((await report('AP',{costCenterId:41})).rows.map(row=>Number(row.document_id)).sort(),[2001,2003]);
 await db.exec('reset role;update gl_impact set accounting_book_id=2 where opening_balance_line_id in(10001,20001)');await runtime.assume();
 const ar=await report('AR',{bookId:1}),ap=await report('AP',{bookId:1});assert.equal(Number(ar.total),54);assert.equal(Number(ap.total),3);assert.ok(!ar.rows.some(row=>Number(row.document_id)===1001));assert.ok(!ap.rows.some(row=>Number(row.document_id)===2001));assert.deepEqual((await report('AR',{bookId:2})).rows.map(row=>Number(row.document_id)),[1001]);assert.deepEqual((await report('AP',{bookId:2})).rows.map(row=>Number(row.document_id)),[2001]);
});

test('a synthetic manual control-account discrepancy remains visible while foreign-company movements remain excluded',async t=>{await tx(t);const first=await report('AR');await db.exec("reset role;insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,accounting_book_id,debit_fx,credit_fx,original_currency_id)values(1,401,'2026-10-01',17,0,1,17,0,1)");await runtime.assume();const r=await report('AR');near(r.summary.subledger,first.summary.subledger);near(r.summary.controlBalance,Number(first.summary.controlBalance)+17);near(r.summary.difference,-17);assert.ok(!r.rows.some(row=>Number(row.document_id)===9501));});

test('generic accounting permission cannot replace either current report-specific grant for a valid non-admin',async t=>{
 await tx(t);assert.equal((await db.query('select app_is_admin() value')).rows[0].value,false);
 for(const[kind,key]of[['AR','receivables-aging'],['AP','payables-aging']]){await db.exec('reset role');await db.query('delete from role_access_matrix where role_id=1 and resource_key=$1',['reports:'+key]);await runtime.assume();await denied('select run_aging_report($1,$2)',[kind,{dateTo:'invalid',page:'invalid'}]);await db.exec('reset role');await db.query('insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(1,$1,true,false,false,false)',['reports:'+key]);await runtime.assume();assert.ok((await report(kind)).rows.length);await db.exec("select set_config('erp.authorized_report_root','',true)");}
});

test('anonymous, service, missing report role and invalid registered company context are denied before declarations',async t=>{
 await tx(t);for(const role of['anon','service_role']){await db.exec('reset role;set role '+role);await denied('select run_aging_report($1,$2)',['AR',{dateTo:'invalid'}]);}
 for(const args of[[1,2,1],[2,4,1],[3,1,2],[4,5,99]]){await runtime.assume(...args);await denied('select run_aging_report($1,$2)',['AP',{dateTo:'invalid'}]);}
});

test('registered device, live session and requested-company membership remain required',async t=>{await tx(t);await db.exec("select set_config('request.headers','{}',false)");await denied('select run_aging_report($1,$2)',['AR',base]);await runtime.assume(3,1,1);await denied('select run_aging_report($1,$2)',['AR',{...base,subsidiaryIds:[2]}],'P0001');await db.exec('reset role;update sessions set revoked_at=now()where user_id=1');await runtime.assume();await denied('select run_aging_report($1,$2)',['AP',base]);});

test('clients cannot call private delivery/report helpers or read raw invoice data; authorized business validation remains intact',async t=>{await tx(t);await denied('select report_delivery_private.run_aging_report($1,$2)',['AR',base]);await denied('select report_access_private.enter($1)',['receivables-aging']);await denied('select *from invoice');await denied('select run_aging_report($1,$2)',['AR',{...base,dateTo:null}],'P0001');});

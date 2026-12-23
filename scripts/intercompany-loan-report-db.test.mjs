if(process.argv.length!==2){process.stderr.write('Isolated intercompany report tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test,before,after}]=await Promise.all([import('node:assert/strict'),import('node:test')]);
const{isolatedIntercompanyReports,movement}=await import('./fixtures/setup-intercompany-reports.mjs');let runtime,db;
before(async()=>{runtime=await isolatedIntercompanyReports('loan');db=runtime.db;});after(async()=>{if(runtime)await runtime.close();});
const base={subsidiaryIds:[1],bookId:1,dateFrom:'2026-10-02',dateTo:'2026-10-03',currencyIds:[1,2]};
const call=async filters=>(await db.query('select public.run_intercompany_loan_report($1::jsonb) value',[{...base,...filters}])).rows[0].value;
const near=(actual,want)=>assert.ok(Math.abs(Number(actual)-want)<.00001,String(actual)+' != '+want);
async function tx(t){await db.exec('reset role;begin');t.after(async()=>{await db.exec('rollback;reset role');runtime.boundary.assertClean();});await runtime.assume();}
async function denied(sql,args=[],code='42501'){await db.exec('savepoint denied');try{await assert.rejects(db.query(sql,args),e=>e.code===code);}finally{await db.exec('rollback to savepoint denied;release savepoint denied');}}

test('actual protected loan report preserves opening, foreign/local totals and assigned/unassigned dimensions',async t=>{
 await tx(t);const r=await call(),foreign=r.currencySummaries.find(x=>Number(x.currencyId)===2),a=r.netPositions.find(x=>Number(x.relatedCompanyId)===10&&Number(x.currencyId)===2);
 assert.equal(r.report,'intercompany-loans');assert.equal(r.total,6);assert.equal(r.details.length,6);near(foreign.receivableOpening,27);near(foreign.receivableClosing,150);near(foreign.payableClosing,40);near(foreign.netPosition,110);near(a.receivableClosing,132);near(a.payableClosing,40);near(a.netPosition,92);near(r.localCurrencySummaries[0].netPosition,270);
 assert.equal(r.quality.unassignedOpeningMovementCount,1);assert.equal(r.quality.unassignedPeriodMovementCount,1);assert.equal(r.quality.hasUnassignedDimensions,true);
});

test('line dimensions remain distinct when an account repeats and extra GL proof rows cannot multiply balances',async t=>{
 await tx(t);const before=await call(),multi=before.details.filter(x=>String(x.note).startsWith('MULTI-'));assert.deepEqual(multi.map(x=>[Number(x.relatedCompanyId),Number(x.originalDebit)]).sort((a,b)=>a[0]-b[0]),[[10,7],[20,11]]);
 await db.exec('reset role');await db.query('insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx)select subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx from gl_impact where transaction_id=$1 and account_id=119',[runtime.seeded['MULTI-A'].transactionId]);await runtime.assume();assert.deepEqual(await call(),before);
});

test('detail search does not alter portfolio totals',async t=>{await tx(t);const original=await call(),searched=await call({search:'MULTI-B'});assert.equal(searched.searchScope,'DETAIL_ONLY');assert.equal(searched.total,1);assert.deepEqual(searched.currencySummaries,original.currencySummaries);assert.deepEqual(searched.localCurrencySummaries,original.localCurrencySummaries);});

test('company, direction, currency and missing-dimension filters keep their financial scope',async t=>{
 await tx(t);const payable=await call({relatedCompanyId:10,direction:'PAYABLE',currencyIds:[2]});assert.equal(payable.total,1);assert.ok(payable.details.every(x=>x.direction==='PAYABLE'&&Number(x.relatedCompanyId)===10));near(payable.currencySummaries[0].payableClosing,40);
 const missing=await call({relatedCompanyState:'UNASSIGNED'});assert.equal(missing.total,1);near(missing.currencySummaries[0].receivableOpening,2);near(missing.currencySummaries[0].receivableClosing,7);
});

test('persisted local FX adjustment and reversal change only local carrying value',async t=>{
 await tx(t);await db.exec('reset role');await movement(db,{label:'FX-LOCAL',date:'2026-10-03',debit:12.34,company:10,fx:1,originalDebit:0,originalCredit:0});await runtime.assume();const r=await call(),detail=r.details.find(x=>x.note==='FX-LOCAL');assert.equal(detail.isFxRevaluation,true);near(detail.originalDebit,0);near(detail.localDebit,12.34);near(r.currencySummaries.find(x=>Number(x.currencyId)===2).netPosition,110);near(r.localCurrencySummaries[0].netPosition,282.34);assert.equal(r.quality.fxAdjustmentMovementCount,1);
 await db.exec('reset role');await movement(db,{label:'FX-REVERSAL',date:'2026-10-03',credit:12.34,company:10,fx:2,originalDebit:0,originalCredit:0});await runtime.assume();near((await call()).localCurrencySummaries[0].netPosition,270);
});

test('opening-balance persisted lines retain native amount and historical local value without double conversion',async t=>{
 await tx(t);await db.exec('reset role');await movement(db,{label:'NATIVE-OPENING',date:'2026-10-01',debit:50,originalDebit:25,company:10,opening:100,rate:2});await runtime.assume();const r=await call();near(r.currencySummaries.find(x=>Number(x.currencyId)===2).receivableOpening,52);near(r.localCurrencySummaries[0].netPosition,320);
});

test('unposted and secondary-book-only journals are excluded and the primary-book restriction remains enforced',async t=>{
 await tx(t);assert.equal((await call()).details.some(x=>['UNPOSTED','SECONDARY-ONLY','UNRELATED-ACCOUNT'].includes(x.note)),false);await denied('select public.run_intercompany_loan_report($1)',[{...base,bookId:10}],'P0001');await db.exec('reset role;update accounting_books set is_active=false where accounting_book_id=1');await runtime.assume();await denied('select public.run_intercompany_loan_report($1)',[base],'P0001');
});

test('anonymous, service, other active role and incomplete company context cannot reach report declarations',async t=>{
 await tx(t);for(const role of['anon','service_role']){await db.exec('reset role;set role '+role);await denied('select public.run_intercompany_loan_report($1)',[{bookId:'invalid'}]);}
 for(const context of[[1,2,1],[2,4,1],[3,1,2],[4,5,99]]){await runtime.assume(...context);await denied('select public.run_intercompany_loan_report($1)',[{bookId:'invalid'}]);}
});

test('current registered session/device revocation and selected-company membership remain required',async t=>{
 await tx(t);await db.exec("select set_config('request.headers','{}',false)");await denied('select public.run_intercompany_loan_report($1)',[base]);await runtime.assume();await db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=2');await runtime.assume();await denied('select public.run_intercompany_loan_report($1)',[{...base,subsidiaryIds:[2],bookId:2}],'P0001');
 await db.exec('reset role;update sessions set revoked_at=now()where user_id=1');await runtime.assume();await denied('select public.run_intercompany_loan_report($1)',[base]);
});

test('non-admin common-menu access cannot replace the current loan-specific report grant',async t=>{
 await tx(t);assert.equal((await db.query('select public.app_is_admin() value')).rows[0].value,false);await db.exec('reset role');await db.exec("delete from role_access_matrix where role_id=1 and resource_key='reports:intercompany-loans'");await runtime.assume();
 await denied('select public.run_intercompany_loan_report($1)',[{bookId:'invalid'}]);await denied('select public.run_accounting_report($1,$2)',['intercompany-loans',{bookId:'invalid'}]);
 await db.exec('reset role');await db.exec("insert into role_access_matrix values(1,'reports:intercompany-loans',true,false,false,false,null,now())");await runtime.assume();assert.equal((await call()).report,'intercompany-loans');await denied('select report_access_private.enter($1)',['intercompany-loans']);
});

test('actual accounting dispatcher preserves the loan result while private calculations and raw rows stay inaccessible',async t=>{
 await tx(t);const direct=await call(),r=(await db.query('select run_accounting_report($1,$2) value',['intercompany-loans',base])).rows[0].value;assert.deepEqual(r,direct);await denied('select report_delivery_private.run_intercompany_loan_report($1)',[base]);await denied('select *from journal_line');await denied('select report_template_private.enter($1,$2)',['reports:accounting-reports','view']);
});

test('authorized invalid filters retain their existing business validation',async t=>{await tx(t);for(const filters of[{dateFrom:'2026-11-01'},{direction:'INVALID'},{relatedCompanyState:'INVALID'}])await denied('select public.run_intercompany_loan_report($1)',[{...base,...filters}],'P0001');});

if(process.argv.length!==2){process.stderr.write('Isolated intercompany report tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test,before,after}]=await Promise.all([import('node:assert/strict'),import('node:test')]);
const{isolatedIntercompanyReports,movement}=await import('./fixtures/setup-intercompany-reports.mjs');let runtime,db;
before(async()=>{runtime=await isolatedIntercompanyReports('commercial');db=runtime.db;});after(async()=>{if(runtime)await runtime.close();});
const base={subsidiaryIds:[1],bookId:1,dateFrom:'2026-10-02',dateTo:'2026-10-03',currencyIds:[2],onlyPending:false,includeZero:true};
const call=async filters=>(await db.query('select public.run_intercompany_commercial_report($1) value',[{...base,...filters}])).rows[0].value;
const near=(a,b)=>assert.ok(Math.abs(Number(a)-b)<.00001,String(a)+' != '+b);
async function tx(t){await db.exec('reset role;begin');t.after(async()=>{await db.exec('rollback;reset role');runtime.boundary.assertClean();});await runtime.assume();}
async function denied(sql,args=[],code='42501'){await db.exec('savepoint denied');try{await assert.rejects(db.query(sql,args),e=>e.code===code);}finally{await db.exec('rollback to savepoint denied;release savepoint denied');}}

test('actual commercial report reconciles foreign documents and ledger by customer/supplier with historical local value',async t=>{
 await tx(t);const r=await call();assert.equal(r.report,'intercompany-commercial');assert.deepEqual(r.accounts.map(x=>x.number).sort(),['113002','211002']);
 for(const direction of['RECEIVABLE','PAYABLE']){const row=r.documents.find(x=>x.direction===direction&&x.documentNumber.endsWith('-CROSS'));assert.ok(row);near(row.appliedAmount,15);near(row.creditAmount,10);near(row.debitAmount,5);near(row.outstanding,80);near(row.historicalLocalOutstanding,160);}
 assert.ok(r.reconciliation.every(x=>Math.abs(Number(x.difference))<.00001));assert.equal(r.documents.length,4);
});

test('cancelled and future applications do not change the cutoff balance',async t=>{await tx(t);const r=await call();assert.ok(r.documents.filter(x=>x.documentNumber.endsWith('-CROSS')).every(x=>Number(x.appliedAmount)===15&&Number(x.outstanding)===80));});

test('fully withheld documents do not fall back to gross amount or create a false pending balance',async t=>{await tx(t);const r=await call(),withheld=r.documents.filter(x=>x.documentNumber.endsWith('-WITHHELD'));assert.equal(withheld.length,2);for(const item of withheld){near(item.originalAmount,0);near(item.outstanding,0);}const pending=await call({onlyPending:true,includeZero:false});assert.equal(pending.documents.length,2);assert.ok(pending.documents.every(x=>x.documentNumber.endsWith('-CROSS')));});

test('detail-only search preserves portfolio summaries and reconciliation',async t=>{await tx(t);const original=await call(),searched=await call({search:'absent-synthetic-search'});assert.equal(searched.searchScope,'DETAIL_ONLY');assert.equal(searched.documents.length,0);assert.equal(searched.details.length,0);assert.deepEqual(searched.currencySummaries,original.currencySummaries);assert.deepEqual(searched.reconciliation,original.reconciliation);});

test('party, direction and currency filters do not combine unrelated subledgers',async t=>{await tx(t);const r=await call({partyKey:'CUSTOMER:10',direction:'RECEIVABLE'});assert.equal(r.documents.length,2);assert.ok(r.documents.every(x=>x.partyType==='CUSTOMER'&&x.direction==='RECEIVABLE'));assert.equal((await call({currencyIds:[1]})).documents.length,0);});

test('missing third-party journal dimensions remain visible as a reconciliation quality issue',async t=>{await tx(t);await db.exec('reset role');await movement(db,{label:'MISSING-CUSTOMER',account:113,debit:5});await runtime.assume();const r=await call();assert.ok(r.quality.missingThirdPartyCount>=1);assert.ok(r.reconciliation.some(x=>Math.abs(Number(x.difference))>=5));});

test('secondary book selection, invalid party and reversed dates retain business denials',async t=>{await tx(t);for(const filters of[{bookId:10},{partyKey:'CUSTOMER:invalid'},{dateFrom:'2026-11-01'},{direction:'INVALID'}])await denied('select public.run_intercompany_commercial_report($1)',[{...base,...filters}],'P0001');});

test('current role/company/session boundaries deny before malformed report declarations',async t=>{
 await tx(t);for(const role of['anon','service_role']){await db.exec('reset role;set role '+role);await denied('select public.run_intercompany_commercial_report($1)',[{bookId:'invalid'}]);}for(const context of[[1,2,1],[2,4,1],[3,1,2],[4,5,99]]){await runtime.assume(...context);await denied('select public.run_intercompany_commercial_report($1)',[{bookId:'invalid'}]);}
 await runtime.assume();await db.exec("select set_config('request.headers','{}',false)");await denied('select public.run_intercompany_commercial_report($1)',[base]);
});

test('foreign selected subsidiary and revoked membership cannot read the other portfolio',async t=>{await tx(t);await db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=2');await runtime.assume();await denied('select public.run_intercompany_commercial_report($1)',[{...base,subsidiaryIds:[2],bookId:2}],'P0001');await db.exec('reset role;update users set is_active=false where user_id=1');await runtime.assume();await denied('select public.run_intercompany_commercial_report($1)',[base]);});

test('non-admin common-menu access and the loan grant cannot replace the commercial-specific report grant',async t=>{
 await tx(t);assert.equal((await db.query('select public.app_is_admin() value')).rows[0].value,false);await db.exec('reset role');await db.exec("delete from role_access_matrix where role_id=1 and resource_key='reports:intercompany-commercial'");await runtime.assume();
 await denied('select public.run_intercompany_commercial_report($1)',[{bookId:'invalid'}]);await denied('select public.run_accounting_report($1,$2)',['intercompany-commercial',{bookId:'invalid'}]);
 await db.exec('reset role');await db.exec("insert into role_access_matrix values(1,'reports:intercompany-commercial',true,false,false,false,null,now())");await runtime.assume();assert.equal((await call()).report,'intercompany-commercial');await denied('select report_access_private.enter($1)',['intercompany-commercial']);
});

test('real dispatcher retains commercial output; direct private report and raw table access remain denied',async t=>{await tx(t);const direct=await call(),r=(await db.query('select public.run_accounting_report($1,$2) value',['intercompany-commercial',base])).rows[0].value;assert.deepEqual(r,direct);await denied('select report_delivery_private.run_intercompany_commercial_report($1)',[base]);await denied('select *from invoice');await denied('select public.run_accounting_report_before_intercompany_commercial($1,$2)',['intercompany-loans',{}]);});

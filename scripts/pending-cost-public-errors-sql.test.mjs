import assert from'node:assert/strict';import{test,before,after}from'node:test';
import{assertIsolatedTestArgs}from'./lib/migration-preview.mjs';assertIsolatedTestArgs();
const{isolatedPendingCostErrorDatabase,validationMessages,conflictMessages,validationFallback,conflictFallback}=await import('./fixtures/pending-cost-error-contract.mjs');
let runtime,db,service,access,serial=0;const auth='Bearer fake-cost-operator';
const grants=[{resourceKey:'reports:accounting-reports',canView:true},{resourceKey:'reports:pending-cost-control',canView:true},{resourceKey:'accounting:journals',canView:true,canEdit:true}];
before(async()=>{runtime=await isolatedPendingCostErrorDatabase();db=runtime.db;service=await import('../dist/modules/reports/pending-cost-control.service.js');access=await import('../dist/modules/security-catalogs/role-access-matrix.module.js');await access.primeRoleAccessCache(auth,{isAdmin:false,grants});});
after(async()=>{access?.invalidateRoleAccessCaches();if(runtime)await runtime.close();});
async function tx(t){await db.exec('reset role;begin');t.after(async()=>{await db.exec('rollback;reset role');runtime.assertClean();});}
const query=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.result;
const payload=(amount='25',extra={})=>({amount,reversalDate:'2026-02-15',reason:'Synthetic current SQL reversal',requestId:'00000000-0000-0000-0000-'+String(++serial).padStart(12,'0'),...extra});
async function seed(){
 const tid=await query('insert into "transaction"(tran_number,status_id)values($1,1)returning transaction_id result',['SYN-COST-'+ ++serial]);
 const id=await query("insert into journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,memo,journal_type,total_debit,total_credit,status)values($1,'2026-01-15',$2,1,2,1,2,'Synthetic source','Costos Pendientes',100,100,'CONTABILIZADO')returning journal_id result",['SYN-COST-'+serial,tid]);
 await db.query("insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,cost_center_id,note,service_month,service_country_id)values($1,1,100,0,100,0,1,'Synthetic cost','2026-01',1),($1,3,0,100,0,100,1,'Synthetic liability','2026-01',1)",[id]);return id;
}
function bridge(){
 const calls=[];globalThis.fetch=async(url,init)=>{
  const target=new URL(String(url));assert.equal(target.origin,'http://127.0.0.1:9');assert.equal(init.method,'POST');assert.equal(new Headers(init.headers).get('Authorization'),auth);assert.equal(new Headers(init.headers).get('apikey'),'fake-public');
  const name=target.pathname.slice('/rest/v1/rpc/'.length),body=JSON.parse(init.body),queries={pending_cost_control_options:['select public.pending_cost_control_options()result',[]],run_pending_cost_control_report:['select public.run_pending_cost_control_report($1)result',[body.p_filters]],pending_cost_reversal_options:['select public.pending_cost_reversal_options($1)result',[body.p_journal_id]],reverse_pending_cost_journal:['select public.reverse_pending_cost_journal($1,$2)result',[body.p_journal_id,body.p_payload]]};
  assert.ok(Object.hasOwn(queries,name));calls.push({name,body});await db.exec('savepoint synthetic_rpc');
  try{const result=await query(...queries[name]);await db.exec('release savepoint synthetic_rpc');return Response.json(result);}
  catch(error){await db.exec('rollback to savepoint synthetic_rpc;release savepoint synthetic_rpc');return Response.json({code:error.code,message:error.message,details:error.detail,hint:error.hint},{status:error.code==='42501'?403:400});}
 };return calls;
}
const run=(id,p)=>service.pendingCostControl(auth,'reverse',{journalId:id,payload:p});
function fail(status,message){return error=>{assert.equal(error.status,status);assert.equal(error.message,message);return true;};}

test('actual protected cost SQL preserves partial/final balances, service dimensions and idempotent retries through the compiled module',async t=>{
 await tx(t);const id=await seed(),calls=bridge(),p=payload();assert.equal((await service.pendingCostControl(auth,'options')).canReverse,true);
 const first=await run(id,p);assert.equal(Number(first.remaining),75);assert.equal(Number(first.amount),25);assert.equal(first.alreadyProcessed,false);
 const retry=await run(id,p);assert.equal(retry.journalId,first.journalId);assert.equal(retry.alreadyProcessed,true);assert.equal(Number(await query('select count(*)result from pending_cost_private.reversals')),1);
 await assert.rejects(run(id,{...p,amount:'40'}),fail(409,conflictMessages[4]));
 const report=await service.pendingCostControl(auth,'run',{dateFrom:'2026-01-01',dateTo:'2026-12-31'});assert.equal(report.rows.length,1);assert.equal(Number(report.rows[0].balance),75);assert.equal(report.rows[0].state,'REVERSADO_PARCIAL');
 const options=await service.pendingCostControl(auth,'reversal-options',{journalId:id});assert.equal(Number(options.balance),75);await assert.rejects(run(id,payload('76')),fail(400,validationMessages[0]));
 const final=await run(id,payload('75'));assert.equal(Number(final.remaining),0);const balances=(await db.query('select account_id,sum(debit_amount-credit_amount)net,sum(debit_fx-credit_fx)native from gl_impact group by account_id')).rows;assert.ok(balances.length>0&&balances.every(row=>Number(row.net)===0&&Number(row.native)===0));
 const lines=(await db.query('select service_month,service_country_id,cost_center_id from journal_line where journal_id=$1',[final.journalId])).rows;assert.ok(lines.length>0&&lines.every(row=>row.service_month==='2026-01'&&Number(row.service_country_id)===1&&Number(row.cost_center_id)===1));assert.ok(calls.every(call=>call.name.startsWith('pending_cost')||call.name.startsWith('run_pending')||call.name.startsWith('reverse_pending')));
});
test('actual SQL validation, closed-period state and invalid casts retain400/409 without returning input text',async t=>{
 await tx(t);const id=await seed();bridge();
 await assert.rejects(run(id,null),fail(400,validationMessages[2]));await assert.rejects(run(id,payload('0')),fail(400,validationMessages[3]));await assert.rejects(run(id,payload('1',{reversalDate:'2026-01-01'})),fail(400,validationMessages[4]));
 await assert.rejects(service.pendingCostControl(auth,'run',{dateFrom:'2026-12-01',dateTo:'2026-01-01'}),fail(400,validationMessages[1]));
 const canary='M03_PENDING_COST_SQL_PRIVATE_CANARY';for(const extra of[{requestId:canary},{amount:canary},{reversalDate:canary}])await assert.rejects(run(id,payload('1',extra)),error=>{assert.equal(error.status,400);assert.equal(error.message,validationFallback);assert.equal(error.message.includes(canary),false);return true;});
 await db.exec('update fiscal_periods set gl_closed=true where fiscal_period_id=1');await assert.rejects(run(id,payload('1')),fail(409,conflictMessages[5]));assert.equal(Number(await query('select count(*)result from pending_cost_private.reversals')),0);
});
test('negative opening source uses the current resolver and preserves original/local currency through partial and full reversal',async t=>{
 await tx(t);
 const input={expectedSubsidiaryId:1,openingDate:'2026-01-31',loadType:'MID_YEAR',transitionAccountId:999,rows:[{account:'513011',debit:'200',credit:'0',foreign:'100'},{account:'224001',debit:'0',credit:'200',foreign:'100'}],costs:[{reference:'SYN-COST-OPENING',periodType:'ACTUAL',originDate:'2026-01-01',party:'Synthetic party',currency:'USD',exchangeRate:'2',serviceMonth:'2026-01',note:'Synthetic opening cost',lines:[{sourceRow:2,account:'513011',debit:'200',credit:'0',debitFx:'100',creditFx:'0',department:'ID:1',costCenter:'ID:1',note:'Synthetic cost'},{sourceRow:3,account:'224001',debit:'0',credit:'200',debitFx:'0',creditFx:'100',department:'ID:1',costCenter:'ID:1',note:'Synthetic liability'}]}]};
 const validated=await query('select opening_balance_validate($1)result',[input]);await query('select opening_balance_post($1)result',[validated.run.id]);bridge();
 const report=await service.pendingCostControl(auth,'run',{dateFrom:'2026-01-01',dateTo:'2026-12-31'});assert.equal(report.rows.length,1);const row=report.rows[0];assert.ok(row.journalId<0&&row.openingSource);assert.equal(Number(row.balance),100);assert.equal(Number(row.localInitial),200);
 const p=payload(),first=await run(row.journalId,p);assert.equal(Number(first.remaining),75);assert.equal((await run(row.journalId,p)).alreadyProcessed,true);await assert.rejects(run(row.journalId,{...p,amount:'30'}),fail(409,conflictMessages[4]));
 await run(row.journalId,payload('75'));const balances=(await db.query('select account_id,sum(debit_amount-credit_amount)net,sum(debit_fx-credit_fx)native from gl_impact group by account_id')).rows;assert.ok(balances.length>0&&balances.every(row=>Number(row.net)===0&&Number(row.native)===0));const links=(await db.query('select source_journal_id,source_opening_id from pending_cost_private.reversals')).rows;assert.ok(links.length===2&&links.every(row=>row.source_journal_id===null&&Number(row.source_opening_id)===-Number(report.rows[0].journalId)));
});
test('SQL-level report/journal role and active-subsidiary checks remain enforced behind a primed caller cache',async t=>{
 await tx(t);const id=await seed();bridge();await db.exec("select set_config('fixture.role','2',true)");await assert.rejects(run(id,payload()),fail(403,'El rol activo no puede realizar esta operación.'));
 await db.exec("select set_config('fixture.role','3',true)");await assert.rejects(run(id,payload()),fail(403,'El rol activo no puede realizar esta operación.'));
 await db.exec("select set_config('fixture.role','1',true);select set_config('fixture.sid','2',true)");await assert.rejects(service.pendingCostControl(auth,'reversal-options',{journalId:id}),fail(403,'El rol activo no puede realizar esta operación.'));
 await db.exec("select set_config('fixture.sid','1',true);update role_access_matrix set can_view=false where role_id=1 and resource_key='reports:pending-cost-control'");await assert.rejects(service.pendingCostControl(auth,'run',{}),fail(403,'El rol activo no puede realizar esta operación.'));assert.equal(Number(await query('select count(*)result from pending_cost_private.reversals')),0);
});

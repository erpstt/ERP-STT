import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated consolidated rate trigger tests accept no arguments.\n');process.exit(2);}
const{setupConsolidatedRateTriggerIsolated}=await import('./fixtures/setup-consolidated-rate-trigger-isolated.mjs');
let f;
before(async()=>{f=await setupConsolidatedRateTriggerIsolated();});
after(async()=>{if(f)await f.close();});
async function transaction(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('reset role;rollback'));}
async function rejected(run,code='42501',actor=[1,1,1,1]){
 const previous=await f.snapshot();await f.assume(...actor);await f.db.exec('savepoint expected_failure');
 try{await assert.rejects(run,error=>error.code===code);}
 finally{await f.db.exec('rollback to savepoint expected_failure;release savepoint expected_failure');}
 assert.deepEqual(await f.snapshot(),previous,'Rejected RPCs preserve rate/period/scope/context rows');
}
async function rejectedOwner(run,code='42501'){
 const previous=await f.snapshot();await f.db.exec('savepoint owner_failure');
 try{await assert.rejects(run,error=>error.code===code);}
 finally{await f.db.exec('rollback to savepoint owner_failure;release savepoint owner_failure');}
 assert.deepEqual(await f.snapshot(),previous,'Rejected raw writes preserve rows; sequences are outside this assertion');
}
const derived=state=>state.consolidated_exchange_rates.find(row=>row.source_subsidiary_id===2&&row.period==='2026-10');
const foreign=state=>state.consolidated_exchange_rates.filter(row=>row.source_subsidiary_id===5);
function expectedDerived(row,closing,average,historical){
 assert.ok(row);assert.equal(row.holding_subsidiary_id,1);assert.equal(row.source_subsidiary_id,2);
 assert.equal(row.from_currency_id,2);assert.equal(row.to_currency_id,1);assert.equal(row.fiscal_period_id,1);
 assert.equal(row.period,'2026-10');assert.equal(Number(row.closing_rate),closing);assert.equal(Number(row.average_rate),average);assert.equal(Number(row.historical_rate),historical);
}

test('current trigger bindings, A06 authorization, native gate and Dec23 internal helper closure remain installed',async t=>{
 await transaction(t);
 assert.deepEqual(await f.catalog(),[
  {tgname:'auto_consolidated_rates_from_period',table_name:'fiscal_periods',function_name:'auto_sync_consolidated_rates',event_mask:21,tgenabled:'O',update_columns:['end_date','start_date']},
  {tgname:'auto_consolidated_rates_from_spot',table_name:'exchange_rates',function_name:'auto_sync_consolidated_rates',event_mask:29,tgenabled:'O',update_columns:['effective_date','spot_rate']}
 ]);
 assert.equal(await f.value("select count(*)::int value from role_access_matrix where resource_key='legacy:all'"),0);
 assert.equal(await f.value("select position('legacy:all'in prosrc)=0 value from pg_proc where oid='rate_security_private.allowed(text,text)'::regprocedure"),true);
 assert.equal(await f.value("select position('legacy:all'in prosrc)=0 value from pg_proc where oid='public.security_assert_role_access(text,text)'::regprocedure"),true);
 for(const signature of f.helperSignatures){
  for(const role of ['anon','authenticated'])assert.equal(await f.value('select has_function_privilege($1,$2,\'EXECUTE\')value',[role,signature]),false);
  for(const role of ['postgres','service_role'])assert.equal(await f.value('select has_function_privilege($1,$2,\'EXECUTE\')value',[role,signature]),true);
 }
 await f.db.exec('savepoint legacy');await assert.rejects(()=>f.db.query("insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(1,'legacy:all',true,true,true,true)"),error=>error.code==='23514');await f.db.exec('rollback to legacy;release legacy');
});

test('a legitimate revisioned rate edit really recalculates closing, average and historical values only for its currency and company',async t=>{
 await transaction(t);const row=await f.daily(),before=await f.snapshot();await f.assume();
 const result=await f.saveDaily(row,1000);assert.equal(Number(result.spot_rate),1000);assert.notEqual(result._revision,row._revision);
 const after=await f.snapshot();expectedDerived(derived(after),0.001,0.0015,0.002);
 assert.deepEqual(foreign(after),foreign(before));assert.deepEqual(after.fiscal_periods,before.fiscal_periods);
 assert.deepEqual(after.exchange_rates.filter(value=>value.exchange_rate_id!==row.exchange_rate_id),before.exchange_rates.filter(value=>value.exchange_rate_id!==row.exchange_rate_id));
 assert.deepEqual(after.contexts,[]);
});

test('the old raw no-op update is prohibited by the current daily guard even for the owner',async t=>{
 await transaction(t);
 await rejectedOwner(()=>f.db.query("update exchange_rates set spot_rate=spot_rate where from_currency_id=1 and to_currency_id=2 and effective_date='2026-10-31'"));
});

test('active permissions, company scope and the native device binding reject unauthorized writes without state changes',async t=>{
 await transaction(t);const row=await f.daily();
 await f.assume(4,5);assert.equal((await f.value("select exchange_rate_access('exchange-rates')value")).canEdit,false);
 await rejected(()=>f.saveDaily(row,1000),'42501',[4,5,1,4]);
 await f.assume(3,1);const partial=(await f.list('exchange-rates')).find(value=>value.exchange_rate_id===row.exchange_rate_id);assert.ok(partial);assert.equal(partial._actions.canEdit,false);
 await rejected(()=>f.saveDaily(row,1000),'42501',[3,1,1,3]);
 await rejected(()=>f.saveDaily(row,1000),'42501',[1,1,1,2]);
 await f.owner();await f.db.exec('savepoint revoked_membership;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');
 await rejected(()=>f.saveDaily(row,1000));
 await f.owner();await f.db.exec('rollback to revoked_membership;release revoked_membership');
});

test('an obsolete optimistic revision cannot replace a concurrent accepted rate or its derived values',async t=>{
 await transaction(t);const row=await f.daily();await f.saveDaily(row,1000);
 await rejected(()=>f.saveDaily(row,1100),'55000');const state=await f.snapshot();expectedDerived(derived(state),0.001,0.0015,0.002);
});

test('locked consolidated rates and closed periods each protect their daily support without partial changes',async t=>{
 await transaction(t);await f.owner();await f.db.exec('savepoint before_lock');
 let row=await f.daily();const consolidated=(await f.list('consolidated-exchange-rates')).find(value=>value.source_subsidiary_id===2);
 assert.ok(consolidated);await f.save('consolidated-exchange-rates',{is_locked:true,_revision:consolidated._revision},consolidated.rate_id);
 await rejected(()=>f.saveDaily(row,1000),'55000');
 await f.owner();await f.db.exec('rollback to before_lock;release before_lock;update fiscal_periods set gl_closed=true where fiscal_period_id=1');
 row=await f.daily();await rejected(()=>f.saveDaily(row,1000),'55000');
});

test('the real period trigger creates only its own company and period even without manual consolidated-edit grants',async t=>{
 await transaction(t);const row=await f.daily();await f.save('exchange-rates',{from_currency_id:1,to_currency_id:2,effective_date:'2026-11-01',spot_rate:1000});
 const before=await f.snapshot();await f.db.exec("delete from role_access_matrix where resource_key='configuration:consolidated-exchange-rates';insert into fiscal_periods(fiscal_period_id,subsidiary_id,start_date,end_date,fiscal_year_id,is_closed)values(9,2,'2026-11-01','2026-11-30',1,false)");
 const after=await f.snapshot(),created=after.consolidated_exchange_rates.find(value=>value.fiscal_period_id===9);
 assert.ok(created);assert.equal(created.source_subsidiary_id,2);assert.equal(created.holding_subsidiary_id,1);assert.equal(created.from_currency_id,2);assert.equal(created.to_currency_id,1);
 for(const key of ['closing_rate','average_rate','historical_rate'])assert.equal(Number(created[key]),0.001);
 assert.deepEqual(after.consolidated_exchange_rates.filter(value=>value.fiscal_period_id!==9),before.consolidated_exchange_rates);
 assert.deepEqual(foreign(after),foreign(before));assert.deepEqual(after.contexts,[]);assert.ok(row._revision);
 // Only the owner inserts this synthetic period. No client period-API or grant
 // is inferred from the trigger's own SECURITY DEFINER recalculation.
});

test('private context capabilities and closed internal helpers cannot be borrowed, and a legacy GUC cannot authorize raw maintenance',async t=>{
 await transaction(t);
 await rejected(()=>f.db.query("select rate_security_private.enter('auto',2,1)"));
 await rejected(()=>f.db.query('select public.consolidation_holding_subsidiary_id()'));
 await f.owner();await f.db.query("select set_config('nexo.consolidated_automation','on',true)");
 await rejectedOwner(()=>f.db.query('update consolidated_exchange_rates set closing_rate=99 where source_subsidiary_id=2'));
 assert.deepEqual((await f.snapshot()).contexts,[]);
});

test('rolling back a successful real edit restores daily, derived and context rows together',async t=>{
 await transaction(t);const row=await f.daily(),before=await f.snapshot();await f.assume();await f.db.exec('savepoint real_rate_edit');
 await f.saveDaily(row,1000);expectedDerived(derived(await f.snapshot()),0.001,0.0015,0.002);
 await f.db.exec('rollback to real_rate_edit;release real_rate_edit');assert.deepEqual(await f.snapshot(),before);
});

test('a failure inside the real derived update reverses the source write and private capabilities atomically',async t=>{
 await transaction(t);const row=await f.daily();
 await f.owner();await f.db.exec("create function synthetic_rate_derived_failure()returns trigger language plpgsql as $$begin raise exception'SYNTHETIC_RATE_DERIVED_FAILURE';end$$;create trigger synthetic_fail_rate_derived before update on consolidated_exchange_rates for each row execute function synthetic_rate_derived_failure()");
 await rejected(()=>f.saveDaily(row,1000),'P0001');
 assert.deepEqual((await f.snapshot()).contexts,[]);
});

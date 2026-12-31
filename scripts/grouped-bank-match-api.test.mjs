import assert from'node:assert/strict';
import {test,beforeEach,afterEach,after}from'node:test';
import {bankReconciliationAction}from'../dist/modules/reports/accounting-reports.service.js';
import {primeRoleAccessCache,invalidateRoleAccessCaches}from'../dist/modules/security-catalogs/role-access-matrix.module.js';
const originalFetch=globalThis.fetch,originalUrl=process.env.SUPABASE_URL,originalKey=process.env.SUPABASE_ANON_KEY;
const auth='Bearer synthetic-grouped-match',origin='https://grouped-match.example.invalid';let calls;
const input={p_bank_account_id:12,p_cutoff:'2026-11-30',p_bank_tran_ids:[400],p_statement_line_ids:[114,116]};
beforeEach(async()=>{process.env.SUPABASE_URL=origin;process.env.SUPABASE_ANON_KEY='synthetic-key';calls=[];invalidateRoleAccessCaches();await primeRoleAccessCache(auth,{isAdmin:false,grants:[{resourceKey:'banking:bank-reconciliations',canView:true,canEdit:true}]});globalThis.fetch=async(url,init)=>{calls.push({url:String(url),init});return Response.json({success:true});};});
afterEach(()=>{globalThis.fetch=originalFetch;invalidateRoleAccessCaches();});
after(()=>{for(const [key,value]of[['SUPABASE_URL',originalUrl],['SUPABASE_ANON_KEY',originalKey]])if(value===undefined)delete process.env[key];else process.env[key]=value;});
test('array selections use grouped RPC with caller authorization and exact context',async()=>{
 assert.deepEqual(await bankReconciliationAction(auth,'match',input),{success:true});assert.equal(calls.length,1);assert.equal(calls[0].url,origin+'/rest/v1/rpc/match_bank_movements');assert.deepEqual(JSON.parse(calls[0].init.body),input);assert.equal(new Headers(calls[0].init.headers).get('Authorization'),auth);
});
test('legacy single-pair callers keep their original RPC signature',async()=>{
 const legacy={p_bank_tran_id:400,p_statement_line_id:116,p_cutoff:'2026-11-30'};await bankReconciliationAction(auth,'match',legacy);assert.equal(calls[0].url,origin+'/rest/v1/rpc/match_bank_transaction');assert.deepEqual(JSON.parse(calls[0].init.body),legacy);
});
test('ambiguous or invalid array selections cannot reach the provider',async()=>{
 for(const patch of[{p_bank_tran_ids:[]},{p_bank_tran_ids:[400,400]},{p_statement_line_ids:[114,'116']},{p_bank_tran_ids:[null]},{p_statement_line_ids:Array.from({length:101},(_,i)=>i+1)},{p_bank_account_id:0},{p_bank_account_id:'12'},{p_cutoff:'2026-02-30'},{p_cutoff:'0000-01-01'},{p_bank_tran_id:400},{notification_channel:'both'}])await assert.rejects(bankReconciliationAction(auth,'match',{...input,...patch}),error=>error.status===400);
 assert.equal(calls.length,0);
});
test('anonymous and read-only roles cannot submit a group',async()=>{
 await assert.rejects(bankReconciliationAction('','match',input),error=>error.status===401);await primeRoleAccessCache(auth,{isAdmin:false,grants:[{resourceKey:'banking:bank-reconciliations',canView:true,canEdit:false}]});await assert.rejects(bankReconciliationAction(auth,'match',input),error=>error.status===403);assert.equal(calls.length,0);
});
test('mismatch and changed source responses have actionable fixed messages',async()=>{
 for(const [code,status,pattern]of[['PBM01',409,/movimientos cambiaron/],['PBM02',422,/totales seleccionados/]]){
  globalThis.fetch=async()=>Response.json({code,message:'synthetic private provider detail'},{status:400});await assert.rejects(bankReconciliationAction(auth,'match',input),error=>error.status===status&&pattern.test(error.message)&&!error.message.includes('private provider'));
 }
});

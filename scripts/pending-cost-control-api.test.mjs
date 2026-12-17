import assert from 'node:assert/strict';import{test}from'node:test';
import{pendingCostControl}from'../dist/modules/reports/pending-cost-control.service.js';
import{primeRoleAccessCache,invalidateRoleAccessCaches}from'../dist/modules/security-catalogs/role-access-matrix.module.js';
import{reportForRoute}from'../dist/modules/reports/report-access.service.js';
test('report and reversal use separate caller-scoped permissions and bounded RPCs',async t=>{
const oldFetch=globalThis.fetch,oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_ANON_KEY;t.after(()=>{globalThis.fetch=oldFetch;invalidateRoleAccessCaches();if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;if(oldKey===undefined)delete process.env.SUPABASE_ANON_KEY;else process.env.SUPABASE_ANON_KEY=oldKey;});
process.env.SUPABASE_URL='https://synthetic.example.invalid';process.env.SUPABASE_ANON_KEY='synthetic-public';const calls=[];globalThis.fetch=async(url,init)=>{calls.push({name:new URL(url).pathname,body:JSON.parse(init.body),auth:new Headers(init.headers).get('authorization')});return Response.json({rows:[]});};
await assert.rejects(pendingCostControl('','options'),e=>e.status===401);
await primeRoleAccessCache('Bearer base',{isAdmin:false,grants:[{resourceKey:'reports:accounting-reports',canView:true}]});await assert.rejects(pendingCostControl('Bearer base','options'),e=>e.status===403);
const grants=[{resourceKey:'reports:accounting-reports',canView:true},{resourceKey:'reports:pending-cost-control',canView:true}];await primeRoleAccessCache('Bearer reader',{isAdmin:false,grants});await assert.rejects(pendingCostControl('Bearer reader','reverse',{journalId:1,payload:{}}),e=>e.status===403);assert.equal(calls.length,0);
await primeRoleAccessCache('Bearer operator',{isAdmin:false,grants:[...grants,{resourceKey:'accounting:journals',canView:true,canEdit:true}]});
for(const journalId of[0,1.5,'1',Number.MAX_SAFE_INTEGER+1])await assert.rejects(pendingCostControl('Bearer operator','reverse',{journalId}),e=>e.status===400);
await pendingCostControl('Bearer operator','options');await pendingCostControl('Bearer operator','run',{subsidiaryId:1,dateTo:'2026-12-16'});await pendingCostControl('Bearer operator','reversal-options',{journalId:7});const payload={amount:'1.25',reason:'Synthetic reason',requestId:'synthetic-id'};await pendingCostControl('Bearer operator','reverse',{journalId:7,payload});
assert.deepEqual(calls.map(c=>c.name),['pending_cost_control_options','run_pending_cost_control_report','pending_cost_reversal_options','reverse_pending_cost_journal'].map(n=>'/rest/v1/rpc/'+n));assert.ok(calls.every(c=>c.auth==='Bearer operator'));assert.deepEqual(calls.at(-1).body,{p_journal_id:7,p_payload:payload});
await pendingCostControl('Bearer operator','reversal-options',{journalId:-7});assert.deepEqual(calls.at(-1).body,{p_journal_id:-7});await pendingCostControl('Bearer operator','reverse',{journalId:-7,payload});assert.deepEqual(calls.at(-1).body,{p_journal_id:-7,p_payload:payload});
for(const path of['/api/reports/pending-cost-control/options','/api/reports/pending-cost-control/run','/api/reports/pending-cost-control/7/reverse'])assert.equal(reportForRoute(path),'pending-cost-control');
globalThis.fetch=async()=>Response.json({code:'22023',message:'El monto supera el saldo disponible.'},{status:400});await assert.rejects(pendingCostControl('Bearer operator','reverse',{journalId:7,payload}),e=>e.status===400&&e.message.includes('saldo disponible'));
});

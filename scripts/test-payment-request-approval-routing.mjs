import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated payment request approval routing tests accept no arguments.\n');process.exit(2);}
const {setupPaymentRequestApprovalRoutingIsolated}=await import('./fixtures/setup-payment-request-approval-routing-isolated.mjs');
let f;
before(async()=>{f=await setupPaymentRequestApprovalRoutingIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('rollback;reset role'));}
async function denied(sql,args=[],code='42501'){
 await f.db.exec('savepoint denial');try{await assert.rejects(f.db.query(sql,args),e=>e.code===code);}finally{await f.db.exec('rollback to savepoint denial;release savepoint denial');}
}
const sources=state=>state.instance.approval_context.approvalSteps.map(s=>s.source);
const people=state=>state.steps.map(s=>s.usuario_aprobador_id);
async function complete(request,actors,financial){
 let state=await f.state(request.id);
 for(const [index,[user,role]]of actors.entries()){
  assert.equal(state.header.assigned_approver_id,user);assert.equal(state.instance.current_level,index+1);
  await f.decide(request.id,user,role);state=await f.state(request.id);assert.equal(state.decisions.length,index+1);
  assert.deepEqual(await f.financialState(),financial);
 }
 assert.equal(state.header.estado,'APROBADO');assert.equal(state.instance.status,'APROBADO');assert.equal(state.header.assigned_approver_id,null);assert.equal(state.instance.current_level,null);
 assert.ok(state.history.length>=actors.length+1);assert.deepEqual(state.notices,actors.map(x=>x[0]));assert.deepEqual(state.jobs.map(j=>j.recipient_user_id),actors.map(x=>x[0]));return state;
}

test('inactive direct UP falls back to subsidiary for new submissions without rewriting existing snapshots',async t=>{
 await tx(t);const c=await f.center();const first=await f.submitLines([f.line(c)]);const original=await f.state(first.id);assert.deepEqual(people(original),[2,11]);
 await f.db.exec('update users set is_active=false where user_id=2');const next=await f.submitLines([f.line(c)]);const state=await f.state(next.id);assert.deepEqual(people(state),[3,11]);assert.deepEqual(sources(state),['SUBSIDIARY','ADMINISTRATIVE']);assert.deepEqual(await f.state(first.id),original);
});

test('single and multiple UP mixed with internal lines retain their route without adding Finance',async t=>{
 await tx(t);const a=await f.center(),b=await f.center('CLIENTE',3),internal=await f.center('INTERNO');await f.owner();await f.db.exec('update subsidiaries set finance_approver_user_id=null where subsidiary_id=1');
 const financial=await f.financialState();
 for(const [lines,expected,actors]of [
  [[f.line(a),f.line(internal,'INTERNO')],[2,11],[[2,4],[11,91]]],
  [[f.line(a),f.line(b),f.line(internal,'INTERNO')],[2,3,11],[[2,4],[3,1],[11,91]]]
 ]){
  const request=await f.submitLines(lines);const state=await f.state(request.id);assert.equal(state.header.approval_route_source,'MIXED');assert.deepEqual(people(state),expected);assert.ok(!sources(state).includes('FINANCE'));assert.deepEqual(state.notices,[2]);assert.deepEqual(await f.financialState(),financial);
  await complete(request,actors,financial);
 }
});

test('tax nature dominates UP and internal dimensions while retaining Tax Finance and Administrative',async t=>{
 await tx(t);const project=await f.center(),internal=await f.center('INTERNO');const financial=await f.financialState();
 const request=await f.submitLines([f.line(project),f.line(internal,'INTERNO'),f.line(internal,'TAX')]);const state=await f.state(request.id);
 assert.deepEqual(people(state),[2,3,11]);assert.deepEqual(sources(state),['TAX_SUPERVISOR','FINANCE','ADMINISTRATIVE']);assert.deepEqual(state.notices,[2]);assert.deepEqual(await f.financialState(),financial);
 await complete(request,[[2,4],[3,1],[11,91]],financial);
});

test('one person holding Finance and Administrative still performs two independent responsibilities',async t=>{
 await tx(t);const c=await f.center('INTERNO');await f.owner();await f.db.exec('update subsidiaries set finance_approver_user_id=11 where subsidiary_id=1');const financial=await f.financialState();const request=await f.submitLines([f.line(c,'INTERNO')]);let state=await f.state(request.id);
 assert.deepEqual(people(state),[11,11]);assert.deepEqual(sources(state),['FINANCE','ADMINISTRATIVE']);await f.decide(request.id,11,91);state=await f.state(request.id);assert.equal(state.header.estado,'PENDIENTE_APROBACION');assert.equal(state.instance.current_level,2);assert.equal(state.header.assigned_approver_id,11);assert.equal(state.decisions.length,1);assert.deepEqual(await f.financialState(),financial);
 await f.decide(request.id,11,91);state=await f.state(request.id);assert.equal(state.decisions.length,2);assert.equal(state.header.estado,'APROBADO');assert.equal(state.header.assigned_approver_id,null);assert.equal(state.instance.current_level,null);assert.deepEqual(state.jobs.map(j=>j.recipient_user_id),[11,11]);assert.deepEqual(await f.financialState(),financial);
});

test('one person holding Tax Finance and Administrative is not deduplicated across responsibilities',async t=>{
 await tx(t);const c=await f.center('INTERNO');await f.owner();await f.db.exec("update subsidiaries set finance_approver_user_id=2,administrative_approver='user:2'where subsidiary_id=1");const financial=await f.financialState();const request=await f.submitLines([f.line(c,'TAX')]);const state=await f.state(request.id);
 assert.deepEqual(people(state),[2,2,2]);assert.deepEqual(sources(state),['TAX_SUPERVISOR','FINANCE','ADMINISTRATIVE']);await complete(request,[[2,4],[2,4],[2,4]],financial);
});

test('inactive foreign or blind Finance configuration rejects atomically with PRF01',async t=>{
 await tx(t);const c=await f.center('INTERNO');const lines=[f.line(c,'INTERNO')];const financial=await f.financialState();
 for(const change of [
  'update users set is_active=false where user_id=3',
  'delete from user_subsidiaries where user_id=3 and subsidiary_id=1',
  'update subsidiaries set finance_approver_user_id=21 where subsidiary_id=1'
 ]){
  await f.owner();await f.db.exec(change);const request=await f.saveLines(lines);const before=await f.state(request.id);await f.assume();await denied('select pr_transition($1)',[{id:request.id,version:request.version,transition:'SUBMIT'}],'PRF01');assert.deepEqual(await f.state(request.id),before);assert.deepEqual(await f.financialState(),financial);
  await f.db.exec('update users set is_active=true where user_id=3;insert into user_subsidiaries(user_id,subsidiary_id)values(3,1)on conflict do nothing;update subsidiaries set finance_approver_user_id=3 where subsidiary_id=1');
 }
});

test('inactive foreign or blind Administrative configuration rejects atomically with PRA01',async t=>{
 await tx(t);const c=await f.center();const lines=[f.line(c)];const financial=await f.financialState();
 for(const change of [
  'update users set is_active=false where user_id=11',
  'delete from user_subsidiaries where user_id=11 and subsidiary_id=1',
  "update subsidiaries set administrative_approver='user:21'where subsidiary_id=1"
 ]){
  await f.owner();await f.db.exec(change);const request=await f.saveLines(lines);const before=await f.state(request.id);await f.assume();await denied('select pr_transition($1)',[{id:request.id,version:request.version,transition:'SUBMIT'}],'PRA01');assert.deepEqual(await f.state(request.id),before);assert.deepEqual(await f.financialState(),financial);
  await f.db.exec("update users set is_active=true where user_id=11;insert into user_subsidiaries(user_id,subsidiary_id)values(11,1)on conflict do nothing;update subsidiaries set administrative_approver='user:11'where subsidiary_id=1");
 }
});

test('inactive or foreign Tax Supervisor raises PRT01 rather than the historical admin fallback',async t=>{
 await tx(t);const c=await f.center('INTERNO');const lines=[f.line(c,'TAX')];const financial=await f.financialState();
 for(const change of ['update users set is_active=false where user_id=2','delete from user_subsidiaries where user_id=2 and subsidiary_id=1']){
  await f.owner();await f.db.exec(change);const request=await f.saveLines(lines);const before=await f.state(request.id);await f.assume();await denied('select pr_transition($1)',[{id:request.id,version:request.version,transition:'SUBMIT'}],'PRT01');assert.deepEqual(await f.state(request.id),before);assert.deepEqual(await f.financialState(),financial);
  await f.db.exec('update users set is_active=true where user_id=2;insert into user_subsidiaries(user_id,subsidiary_id)values(2,1)on conflict do nothing');
 }
});

test('mixed submissions retain owner active-role device Auth-session and company gates',async t=>{
 await tx(t);const project=await f.center(),internal=await f.center('INTERNO');const request=await f.saveLines([f.line(project),f.line(internal,'INTERNO')]);const before=await f.state(request.id);const payload={id:request.id,version:request.version,transition:'SUBMIT'};
 for(const args of [[2,4,1,2],[1,3,1,1],[1,1,2,1],[1,1,1,2],[1,1,1,1,'99999999-0000-4000-8000-000000000099']]){await f.assume(...args);await denied('select pr_transition($1)',[payload]);}
 assert.deepEqual(await f.state(request.id),before);await f.assume();await f.transition(request.id,'SUBMIT');assert.deepEqual(people(await f.state(request.id)),[2,11]);
});

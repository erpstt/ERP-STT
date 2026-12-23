import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated UP approver routing tests accept no arguments.\n');process.exit(2);}
const {setupUpApproverRoutingIsolated}=await import('./fixtures/setup-up-approver-routing-isolated.mjs');
let f;
before(async()=>{f=await setupUpApproverRoutingIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('rollback;reset role'));}
async function denied(sql,args=[],code='42501'){
 await f.db.exec('savepoint denied');try{await assert.rejects(f.db.query(sql,args),e=>e.code===code);}finally{await f.db.exec('rollback to savepoint denied;release savepoint denied');}
}
const audited=async()=>{await f.owner();return(await f.db.query('select *from cost_center_up_approver_audit order by id')).rows;};
const currentCenters=async()=>{await f.owner();return(await f.db.query('select cost_center_id,up_approver_id from cost_centers order by cost_center_id')).rows;};
async function financialState(){
 await f.owner();const result={};
 for(const table of ['journal','journal_line','gl_impact','transaction','supplier_payment','supplier_payment_application','supplier_payment_withholding','bank_transaction','bank_check','bank_check_line','bank_account'])result[table]=await f.value('select coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)value from public."'+table+'"t');
 return result;
}
test('one synthetic database retains protected engines and complete real UP audit constraints',async t=>{
 await tx(t);assert.ok(f.audit.oid);assert.equal(await f.value("select count(*)::int value from pg_constraint where conrelid='cost_center_up_approver_audit'::regclass and contype='f'"),4);
 assert.equal(await f.value("select count(*)::int value from pg_constraint where conrelid='cost_center_up_approver_audit'::regclass and contype='c'"),2);
 assert.equal(await f.value("select count(*)::int value from pg_constraint where conrelid='cost_center_up_approver_audit'::regclass and contype='p'"),1);
 assert.equal(await f.value("select count(*)::int value from pg_attribute where attrelid='cost_center_up_approver_audit'::regclass and attnum>0 and not attisdropped and attnotnull"),9);
 assert.equal(await f.value("select to_regprocedure('payment_request_private.pr_finance_approval_step(bigint)')is not null value"),true);
 assert.equal(await f.value("select count(*)::int value from role_access_matrix where resource_key='legacy:all'"),0);
 assert.match(await f.value("select prosrc value from pg_proc where oid='public.up_reassign_cost_centers(jsonb)'::regprocedure"),/organization_master_private\.access/);
 assert.match(await f.value("select prosrc value from pg_proc where oid='public.expense_approval_email_enqueue(bigint,bigint,bigint)'::regprocedure"),/insert into public\.expense_approval_email_outbox/);
});

test('UP options and lightweight selector preserve active-company and inactive-recipient semantics',async t=>{
 await tx(t);const c=await f.center('CLIENTE',3);await f.owner();await f.db.exec('update users set is_active=false where user_id=3');await f.assume();
 const options=await f.value('select up_approver_options()value');assert.equal(options.permissions.manage,true);assert.ok(options.users.some(u=>u.id===3&&!u.isActive));
 const selector=await f.value('select up_approver_selector_options()value');assert.ok(!selector.some(u=>u.id===3));
 const listed=await f.value('select up_cost_centers_by_approver($1)value',[3]);assert.ok(listed.items.some(x=>x.id===c.cost_center_id));assert.ok(listed.items.every(x=>x.subsidiaryId===1));
 await f.assume(1,1,2);const other=await f.value('select up_approver_selector_options()value');assert.ok(!other.some(u=>u.id===11));assert.ok(!other.some(u=>u.id===3));
 await f.assume(1,501);await f.owner();await f.db.exec("delete from role_permissions where role_id=501 and permission_id=(select permission_id from permissions where code='ORG_UP_APPROVER_VIEW')");await f.assume(1,501);
 assert.ok(Array.isArray(await f.value('select up_approver_selector_options()value')));await denied('select up_approver_options()');
});

test('selected and total reassignment update exactly the intended centers and append real audit rows',async t=>{
 await tx(t);const a=await f.center(),b=await f.center(),unrelated=await f.center('CLIENTE',11),foreign=await f.center('CLIENTE',2,2);await f.assume();
 const selected=await f.reassign(2,3,[a.cost_center_id]);assert.equal(selected.updatedCount,1);
 let rows=await audited();assert.equal(rows.length,1);assert.equal(rows[0].scope,'SELECTED');assert.deepEqual(rows[0].cost_center_ids,[a.cost_center_id]);assert.equal(rows[0].affected_count,1);assert.equal(rows[0].changed_by,1);assert.ok(rows[0].changed_at);
 assert.equal(await f.value('select up_approver_id value from cost_centers where cost_center_id=$1',[b.cost_center_id]),2);
 await f.assume();const pending=await f.value('select up_cost_centers_by_approver($1)value',[2]);assert.ok(pending.items.some(x=>x.id===b.cost_center_id));
 const all=await f.reassign(2,3,[],true);assert.equal(all.updatedCount,pending.total);rows=await audited();assert.equal(rows.length,2);assert.equal(rows[1].scope,'ALL');assert.deepEqual(rows[1].cost_center_ids,[...pending.items.map(x=>x.id)].sort((x,y)=>x-y));
 assert.equal(await f.value('select up_approver_id value from cost_centers where cost_center_id=$1',[unrelated.cost_center_id]),11);
 assert.equal(await f.value('select up_approver_id value from cost_centers where cost_center_id=$1',[foreign.cost_center_id]),2);
});

test('catalog reassignment changes future routes while existing approval snapshots remain unchanged',async t=>{
 await tx(t);const c=await f.center();const first=await f.submit([c]);const original=await f.state(first.id);
 await f.assume();await f.reassign(2,3,[c.cost_center_id]);assert.deepEqual(await f.state(first.id),original);
 const next=await f.submit([c]);const state=await f.state(next.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[3,11]);assert.deepEqual(state.notices,[3]);assert.deepEqual(state.jobs.map(j=>j.recipient_user_id),[3]);
});

test('reassignment requires both explicit cost-center edit and UP manage on the active nonadmin role',async t=>{
 await tx(t);const c=await f.center();
 for(const role of [501,502,503]){
  await f.assume(1,role);assert.equal(await f.value('select app_is_admin()value'),false);const options=await f.value('select up_approver_options()value');assert.equal(options.permissions.manage,false);
  await denied('select up_reassign_cost_centers($1)',[{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[c.cost_center_id]}]);
 }
 await f.assume(1,504);assert.equal((await f.value('select up_approver_options()value')).permissions.manage,true);assert.equal((await f.reassign(2,3,[c.cost_center_id])).updatedCount,1);assert.equal((await audited()).length,1);
});

test('active admin keeps the UP oracle but still needs explicit cost-center edit',async t=>{
 await tx(t);const c=await f.center();await f.assume(4,5);assert.equal(await f.value('select app_is_admin()value'),true);assert.equal(await f.value("select up_approver_has_permission('ORG_UP_APPROVER_MANAGE')value"),true);
 await denied('select up_reassign_cost_centers($1)',[{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[c.cost_center_id]}]);
 await f.owner();await f.db.exec("insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(5,'organization:cost-centers',true,false,true,false)");
 await f.assume(4,5);assert.equal((await f.reassign(2,3,[c.cost_center_id])).updatedCount,1);assert.equal((await audited())[0].changed_by,4);
});

test('UP manage and edit do not grant audit read without UP view',async t=>{
 await tx(t);const c=await f.center();await f.owner();await f.db.exec("delete from role_permissions where role_id=504 and permission_id=(select permission_id from permissions where code='ORG_UP_APPROVER_VIEW')");await f.assume(1,504);
 assert.equal((await f.reassign(2,3,[c.cost_center_id])).updatedCount,1);assert.equal(await f.value('select count(*)::int value from cost_center_up_approver_audit'),0);await denied('select up_approver_options()');
 await f.assume();assert.equal(await f.value('select count(*)::int value from cost_center_up_approver_audit'),1);await f.assume(1,1,2);assert.equal(await f.value('select count(*)::int value from cost_center_up_approver_audit'),0);
});

test('audit write privileges stay closed at table and column level for every client role',async t=>{
 await tx(t);const c=await f.center();await f.assume();await f.reassign(2,3,[c.cost_center_id]);
 for(const role of ['anon','authenticated','service_role']){
  await f.owner();for(const action of ['INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal(await f.value("select has_table_privilege($1,'cost_center_up_approver_audit',$2)value",[role,action]),false);
  for(const action of ['INSERT','UPDATE'])assert.equal(await f.value("select has_column_privilege($1,'cost_center_up_approver_audit','scope',$2)value",[role,action]),false);
  await f.db.exec('set role '+role);await denied("update cost_center_up_approver_audit set scope='ALL'");await denied('delete from cost_center_up_approver_audit');await denied('truncate cost_center_up_approver_audit');
 }
 assert.equal((await audited()).length,1);
});

test('audit storage enforces real foreign keys, scope and positive affected count',async t=>{
 await tx(t);const insert="insert into cost_center_up_approver_audit(subsidiary_id,previous_approver_id,new_approver_id,scope,affected_count,cost_center_ids,changed_by)values($1,2,3,$2,$3,'[]',1)";
 await denied(insert,[999999,'SELECTED',1],'23503');await denied(insert,[1,'INVALID',1],'23514');await denied(insert,[1,'SELECTED',0],'23514');assert.equal((await audited()).length,0);
});

test('audit insertion failure rolls back all center assignments in the same statement',async t=>{
 await tx(t);const a=await f.center(),b=await f.center();const before=await currentCenters();
 await f.db.exec("create function fixture_up_audit_failure()returns trigger language plpgsql as $$begin raise exception using errcode='55000',message='Synthetic audit storage failure';end$$;create trigger fixture_up_audit_failure before insert on cost_center_up_approver_audit for each row execute function fixture_up_audit_failure()");
 await f.assume();await denied('select up_reassign_cost_centers($1)',[{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[a.cost_center_id,b.cost_center_id]}],'55000');
 assert.deepEqual(await currentCenters(),before);assert.equal((await audited()).length,0);
});

test('invalid, changed, foreign-company and inactive-target reassignments leave centers and audit intact',async t=>{
 await tx(t);const c=await f.center(),other=await f.center('CLIENTE',11),foreign=await f.center('CLIENTE',2,2);const before=await currentCenters();
 for(const [payload,code]of [
  [{subsidiary_id:1,current_approver_id:2,new_approver_id:2,reassign_all:false,cost_center_ids:[c.cost_center_id]},'P0001'],
  [{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[]},'P0001'],
  [{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[c.cost_center_id,other.cost_center_id]},'P0001'],
  [{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[c.cost_center_id,foreign.cost_center_id]},'P0001'],
  [{subsidiary_id:2,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[c.cost_center_id]},'42501']
 ]){await f.assume();await denied('select up_reassign_cost_centers($1)',[payload],code);}
 await f.owner();await f.db.exec('update users set is_active=false where user_id=3');await f.assume();await denied('select up_reassign_cost_centers($1)',[{subsidiary_id:1,current_approver_id:2,new_approver_id:3,reassign_all:false,cost_center_ids:[c.cost_center_id]}],'P0001');
 assert.deepEqual(await currentCenters(),before);assert.equal((await audited()).length,0);
});

test('internal centers retain real generated codes, department rules and protected writes',async t=>{
 await tx(t);const c=await f.center('INTERNO');assert.match(c.code,/^INT-/);assert.equal(c.customer_id,null);assert.equal(c.up_approver_id,null);
 await f.assume();const renamed=await f.value("select save_organization_master('cost-centers',$1,$2)value",[{name:'Synthetic internal renamed',_revision:c._revision},c.cost_center_id]);assert.equal(renamed.code,c.code);
 await denied("select save_organization_master('cost-centers',$1,null)",[{name:'Synthetic invalid internal',subsidiary_id:1,cost_center_type:'INTERNO',department_id:c.department_id,customer_id:null,class_id:null,up_approver_id:2}],'22023');
 await denied('update cost_centers set up_approver_id=2 where cost_center_id=$1',[c.cost_center_id]);
});

test('role, device, Auth session, company and stale-version boundaries protect submission atomically',async t=>{
 await tx(t);const c=await f.center();const request=await f.save([c]);const before=await f.state(request.id);const payload={id:request.id,version:request.version,transition:'SUBMIT'};
 for(const args of [[1,3,1,1],[1,1,1,2],[1,1,1,1,'99999999-0000-4000-8000-000000000099'],[1,1,2,1]]){await f.assume(...args);await denied('select pr_transition($1)',[payload]);}
 await f.owner();await f.db.exec('delete from user_roles where user_id=1 and role_id=1');await f.assume();await denied('select pr_transition($1)',[payload]);await f.owner();await f.db.exec('insert into user_roles(user_id,role_id)values(1,1);delete from user_subsidiaries where user_id=1 and subsidiary_id=1');await f.assume();await denied('select pr_transition($1)',[payload]);
 await f.owner();await f.db.exec('insert into user_subsidiaries(user_id,subsidiary_id)values(1,1)');await f.assume();await denied('select pr_transition($1)',[{...payload,version:request.version+1}],'55000');assert.deepEqual(await f.state(request.id),before);
});

test('direct UP routing requires UP then Administrative and rejects compatibility bypasses',async t=>{
 await tx(t);const c=await f.center();const financial=await financialState();const request=await f.submit([c]);let state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[2,11]);assert.deepEqual(state.notices,[2]);assert.deepEqual(await financialState(),financial);
 await f.assume();await denied("select wf_start_entity_without_budget('PAYMENT_REQUEST',$1,'{}')",[request.id]);await denied('select wf_notify_level($1)',[state.instance.id]);
 await f.assume(11,91);await denied('select pr_transition($1)',[{id:request.id,version:state.header.version,transition:'APPROVE'}]);await f.assume(2,4);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.header.estado,'PENDIENTE_APROBACION');assert.equal(state.header.assigned_approver_id,11);assert.deepEqual(state.notices,[2,11]);assert.equal(state.decisions.length,1);assert.deepEqual(await financialState(),financial);
 await f.assume(1,2);assert.equal((await f.value('select pr_options()value')).canExecute,true);await denied('select pr_execute($1)',[{id:request.id,version:state.header.version,date:'2026-10-31',rate:1,bankId:1,method:'TRANSFERENCIA',reference:'SYN-UP-PENDING-NOT-EXECUTED'}],'55000');assert.deepEqual(await financialState(),financial);
 await f.assume(11,91);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.header.estado,'APROBADO');assert.equal(state.instance.status,'APROBADO');assert.equal(state.decisions.length,2);assert.deepEqual(await financialState(),financial);
});

test('subsidiary UP fallback keeps Administrative ending and does not require Finance for projects',async t=>{
 await tx(t);const c=await f.center('CLIENTE',null);await f.owner();await f.db.exec('update subsidiaries set finance_approver_user_id=null where subsidiary_id=1');const request=await f.submit([c]);const state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[3,11]);assert.deepEqual(state.instance.approval_context.approvalSteps.map(s=>s.source),['SUBSIDIARY','ADMINISTRATIVE']);
});

test('multiple UP recipients are sequential, duplicate UP is folded, Administrative remains separate',async t=>{
 await tx(t);const a=await f.center(),b=await f.center('CLIENTE',3);const financial=await financialState();let request=await f.submit([a,b]);let state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[2,3,11]);assert.deepEqual(await financialState(),financial);
 await f.assume(2,4);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.header.estado,'PENDIENTE_APROBACION');assert.equal(state.header.assigned_approver_id,3);assert.deepEqual(state.notices,[2,3]);assert.deepEqual(await financialState(),financial);
 await f.assume(3,1);await f.transition(request.id,'APPROVE');assert.deepEqual(await financialState(),financial);await f.assume(11,91);await f.transition(request.id,'APPROVE');assert.equal((await f.state(request.id)).header.estado,'APROBADO');assert.deepEqual(await financialState(),financial);
 await f.assume();await f.reassign(3,2,[b.cost_center_id]);request=await f.submit([a,b]);state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[2,11]);
});

test('the same user in UP and Administrative must make two distinct decisions',async t=>{
 await tx(t);const c=await f.center();await f.owner();await f.db.exec("update subsidiaries set administrative_approver='user:2'where subsidiary_id=1");const request=await f.submit([c]);let state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[2,2]);
 await f.assume(2,4);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.header.estado,'PENDIENTE_APROBACION');assert.equal(state.decisions.length,1);await f.assume(2,4);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.header.estado,'APROBADO');assert.equal(state.decisions.length,2);
});

test('missing UP follows the current administrative fallback rather than the October rejection',async t=>{
 await tx(t);const c=await f.center('CLIENTE',null);await f.owner();await f.db.exec('update subsidiaries set default_up_approver_id=null where subsidiary_id=1');const request=await f.submit([c]);const state=await f.state(request.id);assert.equal(state.header.approval_route_source,'ADMIN_FALLBACK');assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[4]);
});

test('internal requests preserve Finance then Administrative and deny decisions out of order',async t=>{
 await tx(t);const c=await f.center('INTERNO');const financial=await financialState();const request=await f.submit([c],'INTERNO');let state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[3,11]);assert.deepEqual(state.instance.approval_context.approvalSteps.map(s=>s.source),['FINANCE','ADMINISTRATIVE']);assert.deepEqual(await financialState(),financial);
 await f.assume(11,91);await denied('select pr_transition($1)',[{id:request.id,version:state.header.version,transition:'APPROVE'}]);await f.assume(3,1);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.header.estado,'PENDIENTE_APROBACION');assert.deepEqual(await financialState(),financial);await f.assume(11,91);await f.transition(request.id,'APPROVE');assert.equal((await f.state(request.id)).header.estado,'APROBADO');assert.deepEqual(await financialState(),financial);
});

test('tax requests preserve Supervisor then Finance then Administrative',async t=>{
 await tx(t);const c=await f.center('INTERNO');const financial=await financialState();const request=await f.submit([c],'TAX');let state=await f.state(request.id);assert.deepEqual(state.steps.map(s=>s.usuario_aprobador_id),[2,3,11]);assert.deepEqual(state.instance.approval_context.approvalSteps.map(s=>s.source),['TAX_SUPERVISOR','FINANCE','ADMINISTRATIVE']);assert.deepEqual(await financialState(),financial);
 for(const [user,role,level]of [[2,4,1],[3,1,2],[11,91,3]]){await f.assume(user,role);await f.transition(request.id,'APPROVE');state=await f.state(request.id);assert.equal(state.decisions.length,level);assert.equal(state.header.estado,level<3?'PENDIENTE_APROBACION':'APROBADO');assert.deepEqual(await financialState(),financial);}
 assert.deepEqual(state.notices,[2,3,11]);assert.deepEqual(state.jobs.map(j=>j.recipient_user_id),[2,3,11]);
});

test('missing Finance or Administrative configuration rejects submission without partial workflows',async t=>{
 await tx(t);const internal=await f.center('INTERNO'),project=await f.center();
 await f.owner();await f.db.exec('update subsidiaries set finance_approver_user_id=null where subsidiary_id=1');let request=await f.save([internal],'INTERNO');await denied('select pr_transition($1)',[{id:request.id,version:request.version,transition:'SUBMIT'}],'PRF01');let state=await f.state(request.id);assert.equal(state.header.estado,'BORRADOR');assert.equal(state.instance,undefined);assert.equal(state.jobs.length,0);
 await f.db.exec("update subsidiaries set finance_approver_user_id=3,administrative_approver=null where subsidiary_id=1");request=await f.save([project]);await denied('select pr_transition($1)',[{id:request.id,version:request.version,transition:'SUBMIT'}],'PRA01');state=await f.state(request.id);assert.equal(state.header.estado,'BORRADOR');assert.equal(state.instance,undefined);
 await f.db.exec("update subsidiaries set administrative_approver='user:11',tax_supervisor_user_id=null where subsidiary_id=1");request=await f.save([internal],'TAX');await denied('select pr_transition($1)',[{id:request.id,version:request.version,transition:'SUBMIT'}],'PRT01');state=await f.state(request.id);assert.equal(state.header.estado,'BORRADOR');assert.equal(state.instance,undefined);
});

test('Finance rejection and resubmission archive prior observations without reusing decisions',async t=>{
 await tx(t);const c=await f.center('INTERNO');const request=await f.submit([c],'INTERNO');await f.assume(3,1);await f.transition(request.id,'APPROVE','Synthetic Finance observation');await f.assume(11,91);await f.transition(request.id,'REJECT','Synthetic Administrative rejection');const before=await f.state(request.id);assert.equal(before.header.estado,'RECHAZADO');
 await f.assume();await f.transition(request.id,'SUBMIT');const next=await f.state(request.id);assert.notEqual(next.instance.id,before.instance.id);assert.equal(next.decisions.length,0);assert.deepEqual(next.steps.map(s=>s.usuario_aprobador_id),[3,11]);
 const events=(await f.db.query("select usuario,fecha,nota from solicitudes_pago_eventos where id_solicitud=$1 and accion like 'APROBACION_PREVIA_%'order by id",[request.id])).rows;assert.equal(events.length,before.history.length);
 for(const [index,event]of events.entries()){assert.equal(event.usuario,before.history[index].usuario_id);assert.equal(String(event.fecha),String(before.history[index].fecha_hora));if(before.history[index].comentario_motivo)assert.ok(event.nota.includes(before.history[index].comentario_motivo));}
});

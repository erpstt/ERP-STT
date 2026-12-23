import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated expense approval email tests accept no arguments.\n');process.exit(2);}
const {setupExpenseApprovalEmailIsolated}=await import('./fixtures/setup-expense-approval-email-isolated.mjs');
let fixture;
before(async()=>{fixture=await setupExpenseApprovalEmailIsolated();});
after(async()=>{if(fixture)await fixture.close();});
async function transaction(t){await fixture.owner();await fixture.db.exec('begin');t.after(()=>fixture.db.exec('rollback;reset role'));}
async function denied(sql,params=[],code='42501'){
 await fixture.db.exec('savepoint denied');try{await assert.rejects(fixture.db.query(sql,params),e=>e.code===code);}finally{await fixture.db.exec('rollback to savepoint denied;release savepoint denied');}
}
async function row(id){await fixture.owner();return(await fixture.db.query('select *from expense_approval_email_outbox where id=$1',[id])).rows[0];}

test('real outbox uses protected workflow engines and current finance routing',async t=>{
 await transaction(t);
 assert.equal(await fixture.value("select to_regclass('public.expense_approval_email_outbox')is not null value"),true);
 assert.equal(await fixture.value("select to_regprocedure('payment_request_private.pr_finance_approval_step(bigint)')is not null value"),true);
 assert.equal(await fixture.value("select to_regprocedure('payment_request_private.pr_resolve_payment_request_approver_before_finance(bigint)')is not null value"),true);
 assert.equal(fixture.catalog.length,5);
 const wrapper=await fixture.value("select prosrc value from pg_proc where oid='public.wf_notify_level(bigint)'::regprocedure");assert.match(wrapper,/raise exception using errcode='42501'/);
 const engine=await fixture.value("select prosrc value from pg_proc where oid='payment_request_private.wf_notify_level(bigint)'::regprocedure");assert.match(engine,/expense_approval_email_enqueue/);
 assert.equal(await fixture.value("select count(*)::int value from role_access_matrix where resource_key='legacy:all'"),0);
 assert.equal(await fixture.value("select relrowsecurity and relforcerowsecurity value from pg_class where oid='expense_approval_email_outbox'::regclass"),true);
 for(const role of ['anon','authenticated','service_role']){
  assert.equal(await fixture.value("select has_function_privilege($1,'public.wf_notify_level(bigint)','execute')value",[role]),false);
  for(const table of ['wf_instances','wf_instance_steps','wf_step_decisions','wf_historial_logs','wf_notifications','wf_email_outbox'])for(const action of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal(await fixture.value('select has_table_privilege($1,$2,$3)value',[role,table,action]),false);
 }
});

test('template access follows a registered active role and selected company',async t=>{
 await transaction(t);await fixture.assume(4,5);const settings=await fixture.value("select expense_approval_email_settings('get','{}')value");
 assert.equal(settings.canEdit,true);assert.equal(settings.subsidiary.id,1);assert.equal(settings.template.tipo_notificacion,'SOLICITUD_GASTO_APROBACION');
 await fixture.assume(1,3);assert.equal((await fixture.value("select expense_approval_email_settings('get','{}')value")).canEdit,false);
 await denied("select expense_approval_email_settings('save',$1)value",[{subject:'Synthetic subject',body:'Synthetic body',active:true}]);
 await fixture.assume(1,1,1,2);await denied('select pr_save($1)',[{type:'OTROS',currencyId:1,plannedDate:'2026-10-31',concept:'Synthetic wrong device',lines:[fixture.line()]}]);
 const payload={type:'OTROS',currencyId:1,plannedDate:'2026-10-31',concept:'Synthetic revoked access',lines:[fixture.line()]};
 await fixture.owner();await fixture.db.exec('delete from user_roles where user_id=1 and role_id=1');await fixture.assume();await denied('select pr_save($1)',[payload]);
 await fixture.owner();await fixture.db.exec('insert into user_roles(user_id,role_id)values(1,1);delete from user_subsidiaries where user_id=1 and subsidiary_id=1');await fixture.assume();await denied('select pr_save($1)',[payload]);
 await fixture.owner();await fixture.db.exec('insert into user_subsidiaries(user_id,subsidiary_id)values(1,1)');await fixture.assume();
 const valid=await fixture.value('select pr_save($1)value',[payload]);assert.ok(valid.id);
});

test('authorized submission enqueues a complete immutable business snapshot',async t=>{
 await transaction(t);const request=await fixture.submit('PRIMARY');const jobs=await fixture.jobs(request);assert.equal(jobs.length,1);const [job]=jobs;
 assert.equal(job.status,'PENDIENTE');assert.equal(job.recipient_user_id,2);assert.equal(job.recipient_email,'synthetic-expense-2@example.invalid');
 assert.equal(job.payload.numero_solicitud,request.number??request.numero);assert.match(job.payload.concepto,/^Synthetic original PRIMARY /);
 assert.equal(job.payload.centros_costos.length,1);assert.equal(job.payload.centros_costos[0].id,40);assert.equal(job.payload.lineas.length,1);assert.equal(Number(job.payload.total),17.25);
 assert.match(job.deep_link,new RegExp('id='+request.id+'(?:&|$)'));assert.match(job.deep_link,/company=1(?:&|$)/);
 const original=job.payload;await fixture.db.query("update solicitudes_pago set concepto='Synthetic changed after enqueue'where id=$1",[request.id]);assert.deepEqual((await row(job.id)).payload,original);
});

test('private workflow hook deduplicates and the public compatibility hook stays guarded',async t=>{
 await transaction(t);const request=await fixture.submit('DEDUPE');await fixture.notify(request.instance_id);await fixture.notify(request.instance_id);assert.equal((await fixture.jobs(request)).length,1);
 await fixture.assume();await denied('select public.wf_notify_level($1)',[request.instance_id]);assert.equal((await fixture.jobs(request)).length,1);
});

test('worker RPCs and raw outbox remain inaccessible to browser roles, including forged service claims',async t=>{
 await transaction(t);const request=await fixture.submit('ACL');const [job]=await fixture.jobs(request);
 for(const role of ['anon','authenticated']){
  await fixture.owner();for(const signature of ['expense_approval_email_claim()','expense_approval_email_finish(uuid,uuid,text,text,text)'])assert.equal(await fixture.value('select has_function_privilege($1,$2,\'execute\')value',[role,signature]),false);
  for(const action of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal(await fixture.value('select has_table_privilege($1,\'expense_approval_email_outbox\',$2)value',[role,action]),false);
  await fixture.db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'service_role'})]);await fixture.db.exec('set role '+role);
  await denied('select expense_approval_email_claim()');await denied("select expense_approval_email_finish($1,$2,'ENVIADO',null,null)",[job.id,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);await denied('select *from expense_approval_email_outbox');
 }
 await fixture.owner();assert.equal(await fixture.value("select has_function_privilege('service_role','expense_approval_email_claim()','execute')value"),true);assert.equal((await row(job.id)).status,'PENDIENTE');
 await fixture.db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated'})]);await fixture.db.exec('set role service_role');
 await denied('select expense_approval_email_claim()');await denied("select expense_approval_email_finish($1,$2,'ENVIADO',null,null)",[job.id,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
});

test('service claim establishes an exclusive lease and completion is idempotent',async t=>{
 await transaction(t);const request=await fixture.submit('CLAIM');const [job]=await fixture.jobs(request);const claim=await fixture.claim();
 assert.equal(claim.id,job.id);assert.equal(claim.status,'ENVIANDO');assert.equal(Number(claim.attempts),1);assert.ok(claim.lease);assert.ok(claim.lease_until);assert.equal(await fixture.claim(),null);
 assert.equal(await fixture.finish(claim.id,claim.lease),true);assert.equal(await fixture.finish(claim.id,claim.lease),false);const done=await row(claim.id);
 assert.equal(done.status,'ENVIADO');assert.equal(done.message_id,'synthetic-message');assert.ok(done.sent_at&&done.finished_at);assert.equal(done.lease,null);assert.equal(done.lease_until,null);
});

test('wrong leases and invalid final statuses cannot mutate a claimed notification',async t=>{
 await transaction(t);await fixture.submit('WRONG-LEASE');const claim=await fixture.claim();const prior=await row(claim.id);
 assert.equal(await fixture.finish(claim.id,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),false);assert.deepEqual(await row(claim.id),prior);
 await fixture.service();await denied('select expense_approval_email_finish($1,$2,\'INVALID\',null,null)',[claim.id,claim.lease],'P0001');assert.deepEqual(await row(claim.id),prior);
});

test('confirmed transient failures back off and stop after three attempts',async t=>{
 await transaction(t);await fixture.submit('RETRY');let claim=await fixture.claim();
 for(let attempt=1;attempt<=3;attempt++){
  assert.equal(Number(claim.attempts),attempt);assert.equal(await fixture.finish(claim.id,claim.lease,'REINTENTO',null,'Synthetic SMTP 451'),true);
  const state=await row(claim.id);assert.equal(state.lease,null);assert.equal(state.status,attempt<3?'PENDIENTE':'ERROR');
  if(attempt<3){assert.equal(state.finished_at,null);assert.equal(Number(await fixture.value('select extract(epoch from next_attempt_at-now())value from expense_approval_email_outbox where id=$1',[claim.id])),attempt===1?60:300);assert.equal(await fixture.claim(),null);await fixture.owner();await fixture.db.query('update expense_approval_email_outbox set next_attempt_at=now()where id=$1',[claim.id]);claim=await fixture.claim();}else assert.ok(state.finished_at);
 }
 assert.equal(await fixture.claim(),null);
});

test('expired ambiguous delivery becomes uncertain and is never retried automatically',async t=>{
 await transaction(t);await fixture.submit('AMBIGUOUS');const claim=await fixture.claim();await fixture.owner();await fixture.db.query("update expense_approval_email_outbox set lease_until=now()-interval '1 second'where id=$1",[claim.id]);
 assert.equal(await fixture.claim(),null);const state=await row(claim.id);assert.equal(state.status,'INCIERTO');assert.equal(Number(state.attempts),1);assert.equal(state.lease,null);assert.equal(state.lease_until,null);assert.ok(state.finished_at);
 assert.equal(await fixture.finish(claim.id,claim.lease),false);assert.equal(await fixture.claim(),null);
});

test('role-based recipients are revalidated after enqueue and removal cancels their job',async t=>{
 await transaction(t);const request=await fixture.submit('ROLE');await fixture.owner();await fixture.db.query('delete from expense_approval_email_outbox where request_id=$1',[request.id]);
 await fixture.db.exec("insert into roles(role_id,role_name,is_system_role)values(501,'Synthetic mail recipient',false);insert into user_roles(user_id,role_id)values(2,501)");await fixture.db.query('update wf_instance_steps set usuario_aprobador_id=null,rol_aprobador_id=501 where id=$1',[request.step_id]);
 await fixture.notify(request.instance_id);const jobs=await fixture.jobs(request);assert.equal(jobs.length,1);assert.equal(jobs[0].status,'PENDIENTE');await fixture.db.exec('delete from user_roles where user_id=2 and role_id=501');
 assert.equal(await fixture.claim(),null);const state=await row(jobs[0].id);assert.equal(state.status,'CANCELADO');assert.ok(state.finished_at);assert.match(state.last_error,/ya no está pendiente/i);
});

test('claim revalidates recipient email, active status and company membership',async t=>{
 await transaction(t);for(const [label,sql,restore]of [
  ['EMAIL',"update users set email='synthetic-changed@example.invalid'where user_id=2","update users set email='synthetic-expense-2@example.invalid'where user_id=2"],
  ['ACTIVE','update users set is_active=false where user_id=2','update users set is_active=true where user_id=2'],
  ['COMPANY','delete from user_subsidiaries where user_id=2 and subsidiary_id=1','insert into user_subsidiaries(user_id,subsidiary_id)values(2,1)']
 ]){const request=await fixture.submit(label);const [job]=await fixture.jobs(request);await fixture.db.exec(sql);assert.equal(await fixture.claim(),null);const state=await row(job.id);assert.equal(state.status,'ERROR_SIN_CORREO');assert.ok(state.finished_at);await fixture.db.exec(restore);}
});

test('disabled template records the event and never makes it claimable',async t=>{
 await transaction(t);const beforeDisable=await fixture.submit('PENDING-BEFORE-DISABLE');const [pending]=await fixture.jobs(beforeDisable);assert.equal(pending.status,'PENDIENTE');
 await fixture.assume(4,5);const settings=await fixture.value("select expense_approval_email_settings('get','{}')value");await fixture.value("select expense_approval_email_settings('save',$1)value",[{subject:settings.template.asunto_template,body:settings.template.cuerpo_template,active:false}]);
 const request=await fixture.submit('DISABLED');const [job]=await fixture.jobs(request);assert.equal(job.status,'OMITIDO');assert.ok(job.finished_at);assert.match(job.last_error,/desactivada/i);assert.equal(await fixture.claim(),null);
 assert.equal((await row(pending.id)).status,'OMITIDO');
});

test('UP decision cancels its obsolete notification and enqueues the current administrative stage',async t=>{
 await transaction(t);const request=await fixture.submit('STALE');const [original]=await fixture.jobs(request);await fixture.assume(2,4);await fixture.transition(request.id,'APPROVE');
 const all=await fixture.jobs(request);assert.equal(all.length,2);assert.equal(all[1].recipient_user_id,11);assert.equal(all[1].approval_level,2);const claim=await fixture.claim();assert.equal(claim.id,all[1].id);assert.equal(await fixture.finish(claim.id,claim.lease),true);
 // Transaction timestamps tie; UUID order may claim the current stage before
 // the older stale job. Draining once more must cancel it, never return it.
 assert.equal(await fixture.claim(),null);assert.equal((await row(original.id)).status,'CANCELADO');
 await fixture.assume(11,91);await fixture.transition(request.id,'APPROVE');await fixture.owner();assert.equal(await fixture.value('select estado value from solicitudes_pago where id=$1',[request.id]),'APROBADO');assert.equal(await fixture.claim(),null);
});

test('current internal route notifies Finance before the administrative approver',async t=>{
 await transaction(t);const request=await fixture.submit('FINANCE','INTERNAL');const [first]=await fixture.jobs(request);assert.equal(first.recipient_user_id,3);assert.equal(first.approval_level,1);
 await fixture.assume(3,1);await fixture.transition(request.id,'APPROVE');const all=await fixture.jobs(request);assert.equal(all.length,2);assert.equal(all[1].recipient_user_id,11);assert.equal(all[1].approval_level,2);const claim=await fixture.claim();assert.equal(claim.id,all[1].id);assert.equal(await fixture.finish(claim.id,claim.lease),true);assert.equal(await fixture.claim(),null);assert.equal((await row(first.id)).status,'CANCELADO');
});

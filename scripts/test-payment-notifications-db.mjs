import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

assertIsolatedTestArgs();
const [{PGlite},{setupPaymentNotifications,assumeNotificationUser,assumeNotificationWorker,seedNotificationPayment}]=await Promise.all([import('@electric-sql/pglite'),import('./fixtures/setup-payment-notifications.mjs')]);
const db=new PGlite();
let historicalPaymentId;
before(async()=>{({historicalPaymentId}=await setupPaymentNotifications(db));});
after(()=>db.close());
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const value=async(sql,args=[])=>(await rows(sql,args))[0]?.value;
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
async function flush(){await db.exec('reset role;set constraints all immediate;set constraints all deferred');}
async function denied(sql,args=[],code='42501'){
 await db.exec('savepoint expected_denial');
 try{await assert.rejects(()=>db.query(sql,args),error=>error?.code===code);}
 finally{await db.exec('rollback to expected_denial;release expected_denial');}
}
async function active(enabled=true){await assumeNotificationUser(db,4,5);return value("select payment_email_settings('save',$1) value",[{subject:'Synthetic payment {{referencia_pago}}',body:'<p>Synthetic supplier {{proveedor_nombre}}</p>',active:enabled}]);}
async function queued(t){await tx(t);await active();const id=await seedNotificationPayment(db);await flush();return id;}
const job=()=>value('select payment_email_claim() value');
const finish=(j,status='ENVIADO')=>value('select payment_email_finish($1,$2,$3,$4,$5) value',[j.id,j.lease,status,'SYNTHETIC-NO-SMTP',status==='ERROR'?'Synthetic transport failure':null]);

test('installing and enabling the real outbox does not enqueue the synthetic historical accounting payment',async t=>{
 await tx(t);assert.equal((await value('select payment_email_snapshot($1) value',[historicalPaymentId])).valid,true);
 assert.equal(await value('select count(*)::int value from comunicaciones_logs'),0);
 const settings=await active();assert.ok(settings.subsidiary);assert.equal(settings.template.activo,true);
 await db.exec('reset role');
 assert.equal(await value('select count(*)::int value from comunicaciones_logs'),0);
});

test('deferred accounting events enqueue the final valid snapshot once and repeated equivalent updates deduplicate',async t=>{
 const id=await queued(t),snapshot=await value('select payment_email_snapshot($1) value',[id]);
 assert.equal(snapshot.valid,true);assert.equal(snapshot.email,'supplier@example.invalid');
 let logs=await rows('select * from comunicaciones_logs where payment_id=$1',[id]);assert.equal(logs.length,1);assert.equal(logs[0].estado,'PENDIENTE');assert.deepEqual(logs[0].payload,snapshot);
 await db.query('update supplier_payment set memo=memo where payment_id=$1',[id]);await flush();
 logs=await rows('select * from comunicaciones_logs where payment_id=$1',[id]);assert.equal(logs.length,1);
 assert.equal(await value('select count(*)::int value from comunicaciones_logs where payment_id=$1',[historicalPaymentId]),0);
});

test('service claim and lease finish are idempotent, and an explicit recipient retry preserves audited history without SMTP',async t=>{
 const id=await queued(t);await assumeNotificationWorker(db);const first=await job();assert.equal(first.payment_id,id);assert.equal(first.estado,'ENVIANDO');assert.ok(first.lease);
 assert.equal(await job(),null);
 assert.equal(await value("select payment_email_finish($1,$2,'ENVIADO',null,null) value",[first.id,'99999999-9999-4999-8999-999999999999']),false);
 await denied("select payment_email_finish($1,$2,'PENDIENTE',null,null)",[first.id,first.lease],'P0001');
 assert.equal(await finish(first,'ERROR'),true);assert.equal(await finish(first),false);
 await assumeNotificationUser(db);const retry=await value('select payment_email_resend($1,$2) value',[id,'alternate@example.invalid']);assert.equal(retry.estado,'PENDIENTE');
 await assumeNotificationWorker(db);const second=await job();assert.equal(second.destinatario,'alternate@example.invalid');assert.notEqual(second.lease,first.lease);assert.equal(await finish(second),true);assert.equal(await finish(second),false);
 await assumeNotificationUser(db);const history=await value('select payment_email_history($1) value',[id]);assert.equal(history.length,1);assert.equal(history[0].estado,'ENVIADO');assert.equal(history[0].intentos,2);
 assert.deepEqual(history[0].history.map(item=>item.estado),['ENVIADO','ENVIANDO','REENVIO_SOLICITADO','ERROR','ENVIANDO']);
 await db.exec('reset role');assert.equal(await value('select email value from suppliers where supplier_id=10'),'supplier@example.invalid');
});

test('an expired sending lease becomes uncertain and is never automatically resent',async t=>{
 await queued(t);await assumeNotificationWorker(db);const claimed=await job();
 await db.exec('reset role');await db.query("update comunicaciones_logs set iniciado_at=now()-interval '10 minutes' where id=$1",[claimed.id]);
 await assumeNotificationWorker(db);assert.equal(await job(),null);assert.equal(await finish(claimed),false);assert.equal(await job(),null);
 await db.exec('reset role');assert.equal(await value('select estado value from comunicaciones_logs where id=$1',[claimed.id]),'INCIERTO');
 assert.equal(await value("select count(*)::int value from comunicaciones_intentos where comunicacion_id=$1 and estado='INCIERTO'",[claimed.id]),1);
});

test('disabled templates and invalid supplier addresses remain unsent',async t=>{
 await tx(t);let id=await seedNotificationPayment(db,{reference:'SYNTHETIC-DISABLED'});await flush();
 assert.equal(await value('select estado value from comunicaciones_logs where payment_id=$1',[id]),'OMITIDO');
 await active();await db.exec("reset role;update suppliers set email='synthetic-invalid-address' where supplier_id=10");
 id=await seedNotificationPayment(db,{reference:'SYNTHETIC-INVALID-ADDRESS'});await flush();
 assert.equal(await value('select estado value from comunicaciones_logs where payment_id=$1',[id]),'ERROR_SIN_CORREO');
 await assumeNotificationUser(db);await denied('select payment_email_resend($1,$2)',[id,'bad\r\nrecipient@example.invalid'],'P0001');
 await assumeNotificationWorker(db);assert.equal(await job(),null);
});

test('supplier-payment settings, resend and workers do not consume a different notification type',async t=>{
 await tx(t);await active(false);await db.exec('reset role');
 await db.exec("insert into configuraciones_correos(id_subsidiaria,tipo_notificacion,asunto_template,cuerpo_template,activo) values(1,'ESTADO_CUENTA','Synthetic unrelated subject','Synthetic unrelated body',true)");
 const id=await seedNotificationPayment(db);await flush();assert.equal(await value('select estado value from comunicaciones_logs where payment_id=$1',[id]),'OMITIDO');
 await assumeNotificationUser(db,4,5);assert.equal((await value("select payment_email_settings('get') value")).template.tipo_notificacion,'PAGO_PROVEEDOR');
 await assumeNotificationUser(db);await denied('select payment_email_resend($1,$2)',[id,'retry@example.invalid'],'P0001');
 await db.exec('reset role');await db.exec("insert into comunicaciones_logs(id_subsidiaria,payment_id,customer_id,fecha_corte,tipo_notificacion,fingerprint,estado,payload,asunto_template,cuerpo_template) values(1,null,1,'2026-10-31','ESTADO_CUENTA','SYNTHETIC-OTHER-TYPE','PENDIENTE','{}','Synthetic statement','Synthetic statement')");
 await assumeNotificationWorker(db);assert.equal(await job(),null);
 await db.exec('reset role');assert.equal(await value("select estado value from comunicaciones_logs where tipo_notificacion='ESTADO_CUENTA'"),'PENDIENTE');
});

test('history requires view and active company, resend also requires edit, and private bodies cannot bypass current wrappers',async t=>{
 const id=await queued(t);await assumeNotificationWorker(db);await finish(await job(),'ERROR');
 await assumeNotificationUser(db,1,3);assert.equal((await value('select payment_email_history($1) value',[id])).length,1);await denied('select payment_email_resend($1,$2)',[id,'retry@example.invalid']);
 await assumeNotificationUser(db,1,1,2);await denied('select payment_email_history($1)',[id]);await denied('select payment_email_resend($1,$2)',[id,'retry@example.invalid']);
 await assumeNotificationUser(db);await denied('select supplier_payment_private.payment_email_history($1)',[id]);await denied('select supplier_payment_private.payment_email_resend($1,$2)',[id,'retry@example.invalid']);
 for(const role of ['anon','service_role']){await db.exec('reset role;set role '+role);await denied('select payment_email_history($1)',[id]);await denied('select payment_email_resend($1,$2)',[id,'retry@example.invalid']);}
});

test('revoked registered sessions cannot read payment history or request another recipient',async t=>{
 const id=await queued(t);await assumeNotificationUser(db);assert.equal((await value('select payment_email_history($1) value',[id])).length,1);
 await db.exec('reset role;update sessions set revoked_at=now() where user_id=1');
 await assumeNotificationUser(db);await denied('select payment_email_history($1)',[id]);await denied('select payment_email_resend($1,$2)',[id,'retry@example.invalid']);
});

test('changed payment snapshots supersede pending jobs and invalid accounting cancels them',async t=>{
 const id=await queued(t);await db.query("update supplier_payment set bank_reference='SYNTHETIC-CHANGED' where payment_id=$1",[id]);await flush();
 assert.deepEqual((await rows('select estado from comunicaciones_logs where payment_id=$1 order by estado',[id])).map(row=>row.estado),['CANCELADO','PENDIENTE']);
 await db.query("update supplier_payment set status='ANULADO' where payment_id=$1",[id]);await flush();
 assert.equal((await value('select payment_email_snapshot($1) value',[id])).valid,false);
 assert.equal(await value("select count(*)::int value from comunicaciones_logs where payment_id=$1 and estado='PENDIENTE'",[id]),0);
 await assumeNotificationWorker(db);assert.equal(await job(),null);
});

test('the current travel-settlement guard excludes an otherwise valid synthetic payment from bank-payment notices',async t=>{
 await tx(t);await active();const id=await seedNotificationPayment(db);await db.exec('reset role');
 await db.query('update supplier_payment set travel_application_id=1 where payment_id=$1',[id]);await flush();
 assert.equal((await value('select payment_email_snapshot($1) value',[id])).valid,true);
 assert.equal(await value('select count(*)::int value from comunicaciones_logs where payment_id=$1',[id]),0);
});

test('client and anonymous roles cannot claim or finish worker jobs, mutate outbox tables, or configure mail as non-admin',async t=>{
 await tx(t);await assumeNotificationUser(db);await denied("select payment_email_settings('save',$1)",[{subject:'Synthetic',body:'Synthetic',active:true}],'P0001');
 for(const role of ['authenticated','anon']){
  if(role==='authenticated')await assumeNotificationUser(db);else await db.exec('reset role;set role anon');
  await denied('select payment_email_claim()');await denied("select payment_email_finish('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','ENVIADO',null,null)");
  for(const table of ['configuraciones_correos','comunicaciones_logs','comunicaciones_intentos']){
   await denied('select * from '+table);await denied('delete from '+table);await denied('insert into '+table+' default values');
  }
 }
});

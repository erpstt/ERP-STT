import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
test('statement replies: correlation, sender scope, closest parent, idempotency, tenant isolation and private worker',{timeout:60000},async()=>{
 const db=new PGlite();try{await db.exec(`create role anon;create role authenticated;create role service_role;create schema statement_access_private;
 create function statement_access_private.enter(text,bigint)returns bigint language plpgsql as $$begin if current_setting('test.allowed',true)='no' or coalesce($2,1)<>1 then raise exception using errcode='42501',message='Denied';end if;return 1;end$$;
 create table comunicaciones_logs(id uuid primary key,id_subsidiaria bigint,customer_id bigint,tipo_notificacion text,message_id text,estado text,destinatario text,created_at timestamptz default now(),enviado_at timestamptz,fecha_corte date,payload jsonb default '{}',asunto_template text,cuerpo_template text);
 insert into comunicaciones_logs(id,id_subsidiaria,customer_id,tipo_notificacion,message_id,estado,destinatario)values
 ('00000000-0000-4000-8000-000000000001',1,10,'ESTADO_CUENTA','<first@example.com>','ENVIADO','client@example.com; other@example.com'),
 ('00000000-0000-4000-8000-000000000002',1,10,'ESTADO_CUENTA','<second@example.com>','ENVIADO','client@example.com'),
 ('00000000-0000-4000-8000-000000000003',2,10,'ESTADO_CUENTA','<tenant2@example.com>','ENVIADO','client2@example.com');`);
 await db.exec(await readFile('supabase/migrations/20261210210000_statement_email_replies.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261210225250_statement_reply_images.sql','utf8'));
 await db.exec('set role service_role');const mailbox='sender@gmail.com',claim=(await db.query('select statement_reply_claim($1) d',[mailbox])).rows[0].d;assert.equal(claim.targets.length,3);assert.equal((await db.query('select statement_reply_claim($1) d',[mailbox])).rows[0].d,null);
 const message={message_id:'<reply1@example.com>',sender:'client@example.com',sender_name:'Cliente',subject:'Re: estado',references:['<second@example.com>','<first@example.com>'],received_at:'2026-12-10T18:00:00Z',sent_at:'2026-12-10T17:59:00Z',body:'Confirmo recepción. <script>alert(1)</script>',attachments:[]};
 const ingest=async m=>(await db.query('select statement_reply_ingest($1,$2,$3) d',[mailbox,claim.lease,m])).rows[0].d;
 assert.equal(await ingest(message),true);assert.equal(await ingest(message),false);const image={name:'image.png',mime:'image/png',data:'data:image/png;base64,iVBORw0KGgo='};assert.equal(await ingest({...message,attachments:[image]}),true);assert.equal(await ingest({...message,attachments:[image]}),false);assert.equal(await ingest(message),false);
 assert.equal(await ingest({...message,message_id:'<bad@example.com>',sender:'intruder@example.com'}),false);assert.equal(await ingest({...message,message_id:'<orphan@example.com>',references:['<unrelated@example.com>']}),false);
 assert.equal((await db.query('select statement_reply_finish($1,$2,$3,null) d',[mailbox,claim.lease,claim.targets.map(t=>t.id)])).rows[0].d,true);
 await db.exec('reset role;set role authenticated');const h=(await db.query('select statement_reply_history(10,1) d')).rows[0].d;assert.equal(h.counts.length,1);assert.equal(h.counts[0].communication_id,'00000000-0000-4000-8000-000000000002');assert.equal(h.counts[0].total,1);
 const thread=(await db.query("select statement_communication_thread(10,'00000000-0000-4000-8000-000000000002',1) d")).rows[0].d;assert.equal(thread.replies[0].body,message.body);assert.deepEqual(thread.replies[0].attachments,[image]);assert.equal(thread.original.recipient,'client@example.com');
 await assert.rejects(db.query("select statement_communication_thread(11,'00000000-0000-4000-8000-000000000002',1)"),e=>e.code==='42501');await assert.rejects(db.query('select statement_reply_history(10,2)'),e=>e.code==='42501');await assert.rejects(db.query('select statement_reply_claim($1)',[mailbox]),/permission denied/);await assert.rejects(db.query('select * from statement_reply_private.replies'),/permission denied/);
 await db.exec("reset role;set test.allowed='no';set role authenticated");await assert.rejects(db.query('select statement_reply_history(10,1)'),e=>e.code==='42501');await db.exec('reset role;set role anon');await assert.rejects(db.query('select statement_reply_history(10,1)'),/permission denied/);
 }finally{await db.close();}
});

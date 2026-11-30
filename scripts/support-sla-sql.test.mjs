import test from 'node:test';import assert from 'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';
test('support: business calendar, category routing, deadlines, reminder deduplication, pause and reopening',{timeout:120000},async()=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema asset_posting_private;create schema storage;
 create function asset_posting_private.identity()returns bigint language sql as $$select 1::bigint$$;
 create function app_is_admin()returns boolean language sql as $$select coalesce(current_setting('test.admin',true),'yes')='yes'$$;
 create function app_user_id()returns bigint language sql as $$select coalesce(nullif(current_setting('test.uid',true),''),'1')::bigint$$;
 create table users(user_id bigint primary key,email text,first_name text,last_name text,is_active boolean);insert into users values(1,'ana@example.com','Ana','Pérez',true),(2,'danny.valderrama@grupostt.com','Danny','Valderrama',true),(3,'luis@example.com','Luis','Alba',true),(4,'inactive@example.com','Inactivo','Prueba',false);
 create table roles(role_id bigint primary key,role_name text);insert into roles values(1,'Administrador'),(2,'Contador');create table user_roles(user_id bigint,role_id bigint);insert into user_roles values(1,1),(2,1),(3,1),(4,1);
 create table countries(country_id bigint primary key,name text);insert into countries values(1,'Ecuador');create table subsidiaries(subsidiary_id bigint primary key,name text,country_id bigint,is_active boolean);insert into subsidiaries values(1,'Empresa Ecuador',1,true);
 create table user_subsidiaries(user_id bigint,subsidiary_id bigint);insert into user_subsidiaries values(1,1),(2,1),(3,1),(4,1);
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 await db.exec(await readFile('supabase/migrations/20261130223842_gentia_support_pilot.sql','utf8'));
 // Prime the previous entry point so an already-cached SQL wrapper is tested too.
 await db.query("select public.support_action('options','{}')");
 await db.exec(await readFile('supabase/migrations/20261130233605_support_service_levels_and_routing.sql','utf8'));
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) result',[a,JSON.stringify(p)])).rows[0].result;
 const opt=await action('options'),calendar=opt.settings.calendar;assert.equal(opt.serviceLevels.length,3);assert.equal(opt.assignees.length,3);
 const add=async(at,minutes,cal=calendar)=>(await db.query('select support_private.work_add($1,$2,$3::jsonb) v',[at,minutes,JSON.stringify(cal)])).rows[0].v.toISOString();
 assert.equal(await add('2026-12-04T22:00:00Z',240),'2026-12-07T17:00:00.000Z');
 assert.equal(await add('2026-12-04T22:00:00Z',1440),'2026-12-09T19:00:00.000Z');
 assert.equal(await add('2026-12-04T22:00:00Z',240,{...calendar,holidays:['2026-12-07']}),'2026-12-08T17:00:00.000Z');
 assert.equal(await add('2026-12-07T14:00:00Z',-60),'2026-12-04T22:00:00.000Z');
 assert.equal(await add('2026-12-04T23:00:00Z',0),'2026-12-04T23:00:00.000Z');
 assert.equal(await add('2026-12-06T18:00:00Z',60),'2026-12-07T15:00:00.000Z');
 const area=opt.catalogs.find(c=>c.code==='CON'),cat=opt.catalogs.find(c=>c.code==='CONSULTA');
 await action('catalog-save',{...cat,assignee_id:3});await assert.rejects(action('catalog-save',{...cat,assignee_id:4}),/activo/);
 const payload={request_id:'20000000-0000-4000-8000-000000000001',subsidiary_id:1,area_id:area.id,category_id:cat.id,subject:'Consulta de reporte',description:'Necesito comprender el reporte de retenciones.',priority:'ALTA',files:[]};
 const result=await action('create',payload);let detail=await action('get',{id:result.id});assert.equal(detail.case.assignee_id,3);assert.equal(detail.case.sla_response_minutes,240);assert.ok(detail.sla.first_response_due_at);assert.equal(detail.notifications.find(n=>n.kind==='RESPONSABLE').recipient,'luis@example.com');
 await db.query("update support_private.cases set first_response_due_at='2026-12-07T18:00:00Z',resolution_due_at='2026-12-09T18:00:00Z' where id=$1",[result.id]);
 const schedule=async(at)=>(await db.query('select public.support_schedule_reminders($1) n',[at])).rows[0].n;
 assert.equal(await schedule('2026-12-06T18:00:00Z'),0);assert.equal(await schedule('2026-12-07T17:30:00Z'),1);assert.equal(await schedule('2026-12-07T17:40:00Z'),0);
 assert.equal(await schedule('2026-12-07T18:05:00Z'),2);assert.equal(await schedule('2026-12-07T18:10:00Z'),0);
 assert.equal(await schedule('2026-12-08T17:05:00Z'),2);assert.equal((await db.query("select count(*)::int n from support_private.email_jobs where is_reminder and status='PENDIENTE'")).rows[0].n,2);
 assert.equal(await schedule('2026-12-08T23:10:00Z'),0);
 const reply={id:result.id,version:1,request_id:'20000000-0000-4000-8000-000000000002',body:'Agrego más detalles de la consulta inicial.',status:'EN_PROCESO',files:[]};await action('reply',reply);assert.equal((await action('get',{id:result.id})).case.first_response_at,null);
 await db.exec("set test.uid='3';");await action('reply',{...reply,version:2,request_id:'20000000-0000-4000-8000-000000000003',status:'ESPERANDO_USUARIO',body:'Por favor confirme el número del documento.'});detail=await action('get',{id:result.id});assert.ok(detail.case.first_response_at);assert.ok(detail.case.paused_at);assert.equal(detail.sla.resolution_state,'PAUSADO');assert.equal(await schedule('2026-12-09T18:05:00Z'),0);
 // Simulate one complete working day spent waiting for the requester.
 await db.query("update support_private.cases set paused_at=now()-interval '7 days' where id=$1",[result.id]);const oldDue=new Date(detail.case.resolution_due_at);await action('reply',{...reply,version:3,request_id:'20000000-0000-4000-8000-000000000004',status:'EN_PROCESO',body:'El solicitante confirmó los datos; continuamos.'});detail=await action('get',{id:result.id});assert.equal(detail.case.paused_at,null);assert.ok(new Date(detail.case.resolution_due_at)>oldDue);
 const beforeDue=detail.case.resolution_due_at;await action('reassign',{id:result.id,version:4,assignee_id:2});detail=await action('get',{id:result.id});assert.equal(detail.case.assignee_id,2);assert.equal(detail.case.resolution_due_at,beforeDue);assert.equal(detail.events.length,1);await assert.rejects(action('reassign',{id:result.id,version:4,assignee_id:1}),/cambió/);
 await action('reply',{...reply,version:5,request_id:'20000000-0000-4000-8000-000000000005',status:'RESUELTO'});await db.query('select public.support_email_claim()');assert.equal((await db.query("select count(*)::int n from support_private.email_jobs where is_reminder and status='PENDIENTE'")).rows[0].n,0);
 await action('reply',{...reply,version:6,request_id:'20000000-0000-4000-8000-000000000006',status:'EN_PROCESO'});detail=await action('get',{id:result.id});assert.equal(detail.case.resolved_at,null);assert.ok(new Date(detail.case.resolution_due_at)>new Date());
 const settings={revision:opt.settings.revision,default_assignee_id:2,calendar:{...calendar,holidays:['2026-12-25']},levels:opt.serviceLevels.map(l=>({...l,response_minutes:l.priority==='ALTA'?120:l.response_minutes}))};await action('settings-save',settings);assert.equal((await action('get',{id:result.id})).case.sla_response_minutes,240);await assert.rejects(action('settings-save',settings),/configuración cambió/);
 const current=await action('options');await assert.rejects(action('settings-save',{...settings,revision:current.settings.revision,calendar:{...calendar,workdays:[]}}),/día laboral/);
 await db.exec('set role authenticated;');assert.equal((await action('options')).serviceLevels.length,3);await assert.rejects(db.query('select support_private.core_action(\'options\',\'{}\')'),/permission denied/);await assert.rejects(db.query('select public.support_schedule_reminders()'),/permission denied/);await db.exec("reset role;set test.admin='no';");await assert.rejects(action('settings-save',settings),/únicamente/);
 }finally{await db.close();}
});

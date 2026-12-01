import test from'node:test';import assert from'node:assert/strict';import{supportDb}from'./fixtures/support-db.mjs';
test('all roles: own-case creation, state, conversation and attachments; no other cases or management access',{timeout:120000},async()=>{
 const db=await supportDb();try{
 await db.exec("insert into roles select i,'Rol operativo '||i from generate_series(3,14)i;insert into user_roles select 1,i from generate_series(2,14)i;insert into user_roles values(3,2);");
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) d',[a,JSON.stringify(p)])).rows[0].d;
 const adminOptions=await action('options'),area=adminOptions.catalogs.find(c=>c.kind==='area'),cat=adminOptions.catalogs.find(c=>c.kind==='category');
 const input={request_id:'60000000-0000-4000-8000-000000000001',subsidiary_id:1,area_id:area.id,category_id:cat.id,subject:'Consulta sobre un reporte',description:'Necesito comprender el reporte de retenciones.',priority:'MEDIA',requester_id:3,requester_email:'spoof@example.com',country_name:'Falso',files:[]};
 // Administrator can manage cases, but creating a case still uses assigned active companies.
 await db.exec("insert into subsidiaries values(3,'Empresa inactiva',1,false);insert into user_subsidiaries values(1,3);");
 assert.deepEqual((await action('options')).subsidiaries.map(s=>s.id),[1]);
 for(const subsidiary_id of[2,3])await assert.rejects(action('create',{...input,request_id:`60000000-0000-4000-8000-00000000000${subsidiary_id+6}`,subsidiary_id}),e=>e.code==='42501');
 await db.exec("set test.uid='1';set test.role='2';set test.admin='no';set role authenticated;");
 for(let role=2;role<=14;role++){await db.query(`set test.role='${role}'`);const roleOptions=await action('options');assert.equal(roleOptions.permissions.canCreate,true);assert.deepEqual(roleOptions.subsidiaries.map(s=>s.id),[1]);}
 await db.exec("set test.role='2';");const options=await action('options');assert.equal(options.permissions.manage,false);assert.equal('settings' in options,false);assert.equal('serviceLevels' in options,false);assert.equal('assignees' in options,false);assert.equal('assignee_id' in options.catalogs[0],false);
 const file={path:`1/${input.request_id}/0-${'a'.repeat(64)}.pdf`,name:'consulta.pdf',mime:'application/pdf',size:20};
 const own=await action('create',{...input,files:[file]});assert.deepEqual(await action('create',input),own);
 let detail=await action('get',{id:own.id});assert.equal(detail.case.requester_id,1);assert.equal(detail.case.requester_email,'ana@example.com');assert.equal(detail.case.country_name,'Ecuador');assert.deepEqual(detail.notifications,[]);assert.equal(detail.attachments.length,1);assert.equal('object_path' in detail.attachments[0],false);assert.ok(detail.sla);
 assert.equal((await action('file',{id:own.id,file_id:detail.attachments[0].id})).name,'consulta.pdf');
 const reply={id:own.id,version:1,request_id:'60000000-0000-4000-8000-000000000002',body:'Agrego un dato adicional de mi consulta.',status:'RESUELTO',files:[]};
 await action('reply',reply);detail=await action('get',{id:own.id});assert.equal(detail.case.status,'NUEVO');assert.equal(detail.case.first_response_at,null);assert.equal(detail.messages.length,1);assert.equal('request_id' in detail.messages[0],false);assert.equal(detail.messages[0].new_status,'NUEVO');
 const ownList=await action('list',{scope:'inbox',requester_id:3});assert.equal(ownList.cases.length,1);assert.equal(ownList.counts.open,1);
 for(const operation of['settings-save','catalog-save','reassign','dashboard'])await assert.rejects(action(operation,{}),e=>e.code==='42501');
 await assert.rejects(db.query('select public.support_dashboard()'),e=>e.code==='42501');await assert.rejects(db.query("select support_private.core_action('list','{}')"),/permission denied/);await assert.rejects(db.query("select support_private.admin_action('options','{}')"),/permission denied/);await assert.rejects(db.query('select * from support_private.cases'),/permission denied/);await assert.rejects(db.query('select public.support_email_claim()'),/permission denied/);
 await assert.rejects(action('create',{...input,request_id:'60000000-0000-4000-8000-000000000003',subsidiary_id:2}),e=>e.code==='42501');
 await db.exec("reset role;set test.uid='3';");const other=await action('create',{...input,request_id:'60000000-0000-4000-8000-000000000004'});
 await assert.rejects(action('get',{id:own.id}),e=>e.code==='P0002');await assert.rejects(action('file',{id:own.id,file_id:1}),e=>e.code==='P0002');await assert.rejects(action('reply',{...reply,version:2,request_id:'60000000-0000-4000-8000-000000000005'}),e=>e.code==='P0002');assert.equal(await action('lookup',{request_id:input.request_id}),null);assert.equal((await action('list',{scope:'inbox'})).cases.length,1);
 await db.exec("set test.uid='2';set test.role='1';set test.admin='yes';");assert.equal((await action('options')).permissions.manage,true);assert.equal((await action('list',{scope:'inbox'})).cases.length,2);
 const staffReply={...reply,version:2,request_id:'60000000-0000-4000-8000-000000000006',status:'ESPERANDO_USUARIO',body:'Por favor confirme el número de la factura.'};await action('reply',staffReply);detail=await action('get',{id:own.id});assert.equal(detail.case.status,'ESPERANDO_USUARIO');assert.ok(detail.case.first_response_at);assert.ok(detail.case.paused_at);
 // An administrator's previous reply cannot be replayed after switching to an ordinary role.
 await db.exec("insert into user_roles values(2,2);set test.role='2';set test.admin='no';");assert.equal(await action('lookup',{request_id:staffReply.request_id}),null);await assert.rejects(action('reply',staffReply),e=>e.code==='P0002');
 await db.exec("set test.uid='1';");await action('reply',{...reply,version:3,request_id:'60000000-0000-4000-8000-000000000007',body:'La factura que consulto es la número 123.'});detail=await action('get',{id:own.id});assert.equal(detail.case.status,'EN_PROCESO');assert.equal(detail.case.paused_at,null);
 await db.exec("set test.uid='2';set test.role='1';set test.admin='yes';");await action('reply',{...reply,version:4,request_id:'60000000-0000-4000-8000-000000000008'});
 await db.exec("set test.uid='1';set test.role='2';set test.admin='no';");await action('reply',{...reply,version:5,request_id:'60000000-0000-4000-8000-000000000009',body:'Necesito más ayuda con este mismo caso.'});detail=await action('get',{id:own.id});assert.equal(detail.case.status,'EN_PROCESO');assert.equal(detail.case.resolved_at,null);
 await db.exec("set test.role='99';");await assert.rejects(action('options'),e=>e.code==='42501');await db.exec("set test.role='2';set test.session='no';");await assert.rejects(action('options'),e=>e.code==='42501');await db.exec("set test.session='yes';update users set is_active=false where user_id=1;");await assert.rejects(action('options'),e=>e.code==='42501');await db.exec('set role anon;');await assert.rejects(action('options'),/permission denied/);assert.ok(other.id);
 }finally{await db.close();}
});

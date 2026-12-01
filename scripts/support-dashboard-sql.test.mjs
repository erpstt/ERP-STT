import test from'node:test';import assert from'node:assert/strict';import{supportDb}from'./fixtures/support-db.mjs';
test('support dashboard: full dataset aggregates, business hours, filters, empty states and Administrator boundary',{timeout:120000},async()=>{
 const db=await supportDb();try{
 const catalog=(await db.query('select * from support_private.catalog')).rows;
 const area=catalog.find(c=>c.code==='CON'),fin=catalog.find(c=>c.code==='FIN'),error=catalog.find(c=>c.code==='ERROR'),consult=catalog.find(c=>c.code==='CONSULTA');
 await db.query('update support_private.catalog set assignee_id=3 where id=$1',[consult.id]);
 await db.query(`insert into support_private.cases(request_id,subsidiary_id,subsidiary_name,country_name,area_id,area_name,category_id,category_name,subject,description,priority,status,requester_id,requester_name,requester_email,assignee_id,assignee_email,created_at,updated_at,resolved_at,first_response_at)
 select gen_random_uuid(),case when i>100 then 2 else 1 end,case when i>100 then 'Empresa Costa Rica' else 'Empresa Ecuador'end,'Ecuador',case when i<=50 then $1::bigint else $2::bigint end,'Área histórica',case when i<=50 then $3::bigint else $4::bigint end,'Categoría histórica','Caso de prueba '||i,'Descripción amplia de una consulta de soporte.',case when i<=65 then'ALTA'else'MEDIA'end,
 case when i<=60 then'RESUELTO'when i<=80 then'EN_PROCESO'when i<=90 then'NUEVO'when i<=100 then'ESPERANDO_USUARIO'else'NUEVO'end,
 1,'Ana Pérez','ana@example.com',2,'danny.valderrama@grupostt.com',
 case when i>100 then '2026-10-01 14:00Z'::timestamptz when i between 81 and 90 then '2026-11-29 14:00Z'::timestamptz else '2026-11-02 14:00Z'::timestamptz end,
 '2026-11-02 14:00Z',case when i<=50 then '2026-11-02 16:00Z'::timestamptz when i<60 then '2026-11-02 21:00Z'::timestamptz when i=60 then '2026-11-06 14:00Z'::timestamptz end,
 case when i<=50 or i between 91 and 100 then '2026-11-02 15:00Z'::timestamptz when i<=60 then '2026-11-02 19:00Z'::timestamptz end
 from generate_series(1,110)i`,[area.id,fin.id,error.id,consult.id]);
 await db.exec("update support_private.cases set first_response_due_at='2026-11-02 18:00Z',resolution_due_at='2026-11-04 20:00Z' where id<=100;update support_private.cases set first_response_due_at=now()+interval '2 days',resolution_due_at=now()+interval '3 days' where status='NUEVO' and id<=100;");
 const dashboard=async(p={})=>(await db.query('select public.support_dashboard($1::jsonb) d',[JSON.stringify(p)])).rows[0].d;
 const period={date_from:'2026-11-01',date_to:'2026-11-30'};const d=await dashboard(period),s=d.summary;
 assert.equal(s.total,100);assert.equal(s.resolved,60);assert.equal(s.pending,40);assert.equal(s.in_progress,20);assert.equal(s.new,10);assert.equal(s.waiting,10);assert.equal(s.overdue,20);assert.equal(s.high_priority,5);assert.equal(s.resolution_rate,60);
 assert.equal(s.response_count,70);assert.equal(s.response_on_time,60);assert.equal(s.response_compliance,85.7);assert.equal(s.average_response_hours,1.57);assert.equal(s.resolution_compliance,98.3);assert.equal(s.average_resolution_hours,3.32);
 assert.equal(d.areas.reduce((a,r)=>a+r.total,0),100);assert.equal(d.states.reduce((a,r)=>a+r.total,0),100);assert.equal(d.priorities.reduce((a,r)=>a+r.total,0),100);assert.equal(d.aging.reduce((a,r)=>a+r.total,0),40);assert.equal(d.series.reduce((a,r)=>a+r.total,0),100);assert.equal(d.series.length,30);
 assert.equal(d.areas.find(a=>a.id===area.id).name,'Contabilidad');assert.equal(d.attention.length,8);assert.equal(d.attention[0].overdue,true);assert.equal(d.assignees.find(a=>a.id===3).pending,40);assert.equal(d.options.subsidiaries.length,2);
 assert.equal((await dashboard({...period,area_id:area.id})).summary.total,50);assert.equal((await dashboard({...period,category_id:consult.id,assignee_id:3})).summary.pending,40);assert.equal((await dashboard({...period,priority:'ALTA'})).summary.total,65);
 assert.equal((await dashboard({subsidiary_id:2})).summary.total,10);assert.equal((await dashboard({})).summary.total,110);
 const empty=await dashboard({...period,area_id:999999});assert.equal(empty.summary.total,0);assert.equal(empty.summary.response_compliance,null);assert.equal(empty.summary.resolution_rate,null);assert.equal(empty.summary.average_response_hours,null);assert.deepEqual(empty.areas,[]);
 await assert.rejects(dashboard({date_from:'2026-12-01',date_to:'2026-11-01'}),/fecha inicial/);
 // The UTC-to-local boundary must exclude 23:59 on the previous Costa Rica day.
 await db.exec(`insert into support_private.cases(request_id,subsidiary_id,subsidiary_name,country_name,area_id,area_name,category_id,category_name,subject,description,priority,requester_id,requester_name,requester_email,assignee_id,assignee_email,created_at)
 select gen_random_uuid(),1,'Ecuador','Ecuador',${area.id},'Contabilidad',${error.id},'Error','Caso de límite','Caso para verificar el límite del período.','MEDIA',1,'Ana','ana@example.com',2,'danny.valderrama@grupostt.com',d from unnest(array['2026-11-01 05:59Z'::timestamptz,'2026-11-01 06:00Z'::timestamptz])d;`);
 assert.equal((await dashboard({date_from:'2026-11-01',date_to:'2026-11-01'})).summary.total,1);
 await db.exec('set role authenticated;');assert.equal((await dashboard(period)).summary.total,101);await assert.rejects(db.query('select * from support_private.cases'),/permission denied/);await db.exec("reset role;set test.admin='no';");await assert.rejects(dashboard(period),/únicamente/);await db.exec("set test.admin='yes';set test.session='no';");await assert.rejects(dashboard(period),/No session/);await db.exec('set role anon;');await assert.rejects(dashboard(period),/permission denied/);
 }finally{await db.close();}
});

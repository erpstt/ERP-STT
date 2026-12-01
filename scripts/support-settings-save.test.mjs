import test from'node:test';import assert from'node:assert/strict';import{supportDb}from'./fixtures/support-db.mjs';
import{readFile}from'node:fs/promises';
test('settings save: screenshot values, holiday, revision, round trip and no case changes',{timeout:120000},async()=>{
 const db=await supportDb();try{
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) d',[a,JSON.stringify(p)])).rows[0].d;
 const before=await action('options'),levels=before.serviceLevels.map(l=>({...l,response_minutes:({ALTA:240,MEDIA:480,BAJA:720})[l.priority],resolution_minutes:({ALTA:720,MEDIA:1440,BAJA:1920})[l.priority]}));
 const payload={revision:before.settings.revision,default_assignee_id:2,calendar:{...before.settings.calendar,holidays:['2026-12-01'],holiday_reasons:{'2026-12-01':'Día de la Abolición del Ejército'}},levels};
 await db.exec('set role authenticated;');assert.deepEqual(await action('settings-save',payload),{saved:true});
 const saved=await action('options');assert.equal(saved.settings.revision,before.settings.revision+1);assert.deepEqual(saved.settings.calendar.holidays,['2026-12-01']);assert.deepEqual(saved.serviceLevels,levels);
 await assert.rejects(action('settings-save',payload),/configuración cambió/);assert.equal((await action('options')).settings.revision,saved.settings.revision);
 await assert.rejects(action('settings-save',{...payload,revision:saved.settings.revision,calendar:{...payload.calendar,workdays:[]}}),/día laboral/);
 await db.exec("reset role;set test.admin='no';");await assert.rejects(action('settings-save',{...payload,revision:saved.settings.revision}),e=>e.code==='42501');
 assert.equal((await db.query('select count(*)::int n from support_private.cases')).rows[0].n,0);assert.equal((await db.query('select count(*)::int n from support_private.email_jobs')).rows[0].n,0);
 }finally{await db.close();}
});

test('2027 national holidays: reasons, preserved settings, working hours, case snapshots and validation',{timeout:120000},async()=>{
 const db=await supportDb();try{
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) d',[a,JSON.stringify(p)])).rows[0].d;
 let o=await action('options');assert.equal(o.settings.calendar.holidays.length,12);assert.equal(Object.keys(o.settings.calendar.holiday_reasons).length,12);assert.equal(o.settings.calendar.holiday_reasons['2027-12-01'],'Día de la Abolición del Ejército');
 const expected=['2027-01-01','2027-03-25','2027-03-26','2027-04-11','2027-05-01','2027-07-25','2027-08-02','2027-08-15','2027-08-31','2027-09-15','2027-12-01','2027-12-25'];assert.deepEqual(o.settings.calendar.holidays,expected);
 const math=await db.query("select support_private.work_add('2027-03-24T22:00:00Z',120,$1::jsonb) due,support_private.work_minutes('2027-03-24T22:00:00Z','2027-03-29T15:00:00Z',$1::jsonb) minutes",[JSON.stringify(o.settings.calendar)]);assert.equal(new Date(math.rows[0].due).toISOString(),'2027-03-29T15:00:00.000Z');assert.equal(Number(math.rows[0].minutes),120);
 const seed=await readFile('supabase/migrations/20261201010959_support_holiday_reasons_cr_2027.sql','utf8');
 await db.exec("update support_private.settings set calendar=jsonb_set(jsonb_set(calendar,'{holidays}',calendar->'holidays'||'[\"2026-12-01\",\"2028-02-01\"]'::jsonb),'{holiday_reasons}',calendar->'holiday_reasons'||'{\"2028-02-01\":\"Cierre de empresa\",\"2027-01-01\":\"Año Nuevo de la empresa\"}'::jsonb) where id=true;");await db.exec(seed);o=await action('options');assert.equal(o.settings.calendar.holidays.length,14);assert.equal(o.settings.calendar.holiday_reasons['2026-12-01'],'Día de la Abolición del Ejército');assert.equal(o.settings.calendar.holiday_reasons['2028-02-01'],'Cierre de empresa');assert.equal(o.settings.calendar.holiday_reasons['2027-01-01'],'Año Nuevo de la empresa');assert.equal(o.settings.calendar.start_minute,480);assert.equal(o.settings.calendar.end_minute,1020);
 const area=o.catalogs.find(c=>c.kind==='area'),cat=o.catalogs.find(c=>c.kind==='category');const created=await action('create',{request_id:'70000000-0000-4000-8000-000000000001',subsidiary_id:1,area_id:area.id,category_id:cat.id,subject:'Consulta del calendario',description:'Necesito confirmar el calendario laboral.',priority:'MEDIA',files:[]});const before=(await action('get',{id:created.id})).case;
 const payload={revision:o.settings.revision,default_assignee_id:2,calendar:{...o.settings.calendar,holiday_reasons:{...o.settings.calendar.holiday_reasons,'2027-12-01':'Conmemoración: Día de la Abolición del Ejército'}},levels:o.serviceLevels};
 await db.exec('set role authenticated;');await action('settings-save',payload);const saved=await action('options');assert.equal(saved.settings.calendar.holiday_reasons['2027-12-01'],payload.calendar.holiday_reasons['2027-12-01']);assert.deepEqual(saved.serviceLevels,o.serviceLevels);const after=(await action('get',{id:created.id})).case;assert.deepEqual(after.sla_calendar,before.sla_calendar);assert.equal(after.first_response_due_at,before.first_response_due_at);
 for(const bad of[null,[],{'2029-01-01':'Fuera de la lista'},{'2027-12-01':''},{'2027-12-01':7},{'2027-12-01':'x'.repeat(201)}])await assert.rejects(action('settings-save',{...payload,revision:saved.settings.revision,calendar:{...payload.calendar,holiday_reasons:bad}}),/motivo/);
 // Older clients send just dates: preserve known labels and prune removed dates.
 const legacy={...payload.calendar,holidays:['2027-12-01']};delete legacy.holiday_reasons;await action('settings-save',{...payload,revision:saved.settings.revision,calendar:legacy});const legacySaved=(await action('options')).settings.calendar;assert.deepEqual(legacySaved.holiday_reasons,{'2027-12-01':payload.calendar.holiday_reasons['2027-12-01']});
 }finally{await db.close();}
});

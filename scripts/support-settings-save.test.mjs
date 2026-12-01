import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{supportDb}from'./fixtures/support-db.mjs';
test('settings save: screenshot values, holiday, revision, round trip and no case changes',{timeout:120000},async()=>{
 const db=await supportDb();try{
 await db.exec(await readFile('supabase/migrations/20261201000901_fix_support_settings_save.sql','utf8'));
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) d',[a,JSON.stringify(p)])).rows[0].d;
 const before=await action('options'),levels=before.serviceLevels.map(l=>({...l,response_minutes:({ALTA:240,MEDIA:480,BAJA:720})[l.priority],resolution_minutes:({ALTA:720,MEDIA:1440,BAJA:1920})[l.priority]}));
 const payload={revision:before.settings.revision,default_assignee_id:2,calendar:{...before.settings.calendar,holidays:['2026-12-01']},levels};
 await db.exec('set role authenticated;');assert.deepEqual(await action('settings-save',payload),{saved:true});
 const saved=await action('options');assert.equal(saved.settings.revision,before.settings.revision+1);assert.deepEqual(saved.settings.calendar.holidays,['2026-12-01']);assert.deepEqual(saved.serviceLevels,levels);
 await assert.rejects(action('settings-save',payload),/configuración cambió/);assert.equal((await action('options')).settings.revision,saved.settings.revision);
 await assert.rejects(action('settings-save',{...payload,revision:saved.settings.revision,calendar:{...payload.calendar,workdays:[]}}),/día laboral/);
 await db.exec("reset role;set test.admin='no';");await assert.rejects(action('settings-save',{...payload,revision:saved.settings.revision}),/únicamente/);
 assert.equal((await db.query('select count(*)::int n from support_private.cases')).rows[0].n,0);assert.equal((await db.query('select count(*)::int n from support_private.email_jobs')).rows[0].n,0);
 }finally{await db.close();}
});

import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated statement schedule tests accept no arguments.\n');process.exit(2);}
const {setupStatementScheduleIsolated}=await import('./fixtures/setup-statement-schedule-isolated.mjs');
let f;
before(async()=>{f=await setupStatementScheduleIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('rollback;reset role'));}
async function denied(sql,args=[],code='42501'){
 await f.db.exec('savepoint denial');try{await assert.rejects(f.db.query(sql,args),e=>e.code===code);}finally{await f.db.exec('rollback to savepoint denial;release savepoint denial');}
}
const input=overrides=>({subject:'Synthetic statement subject',body:'<p>Synthetic statement body</p>',active:false,day:15,time:'14:35',...overrides});
for(const [label,day,time,at,expected]of [
 ['before configured minute',15,'14:35','2026-09-15 14:34',false],
 ['at configured minute',15,'14:35','2026-09-15 14:35',true],
 ['wrong calendar day',15,'14:35','2026-09-16 14:35',false],
 ['short February',31,'08:00','2026-02-28 08:00',true],
 ['leap February',31,'08:00','2028-02-29 08:00',true],
 ['short April',31,'08:00','2026-04-30 08:00',true]
])test('original calendar: '+label,async t=>{
 await tx(t);assert.equal(await f.value('select statement_schedule_due($1,$2,$3)value',[day,time,at]),expected);
 if(label==='at configured minute')assert.equal(await f.value('select statement_schedule_due($1,$2,$3)value',[day,time,'2026-09-15 14:36']),true);
});

test('authorized settings round-trip preserves day time and savepoint rollback',async t=>{
 await tx(t);await f.assume();const defaults=await f.settings('save',{subject:'Synthetic default schedule',body:'<p>Synthetic</p>',active:false});assert.equal(defaults.template.envio_dia,1);assert.equal(defaults.template.envio_hora,'08:00:00');
 const previous=await f.settings('save',input({day:8,time:'09:10'}));await f.db.exec('savepoint configuration');
 const saved=await f.settings('save',input());assert.equal(saved.template.envio_dia,15);assert.equal(saved.template.envio_hora,'14:35:00');assert.equal(saved.template.activo,false);
 assert.deepEqual(await f.settings(),saved);await f.db.exec('rollback to savepoint configuration');assert.deepEqual(await f.settings(),previous);
});

test('real day time and template constraints reject invalid saves without altering previous settings',async t=>{
 await tx(t);await f.assume();await f.settings('save',input());const before=await f.rows();
 for(const [payload,code]of [[input({day:0}),'23514'],[input({day:32}),'23514'],[input({time:'24:00'}),'23514'],[input({time:'14:35:01'}),'23514'],[input({subject:'Synthetic\nHeader'}),'P0001'],[input({body:''}),'P0001']]){
  await f.assume();await denied("select statement_settings('save',$1)",[payload],code);assert.deepEqual(await f.rows(),before);
 }
 await f.assume();const last=await f.settings('save',input({day:31,time:'23:59'}));assert.equal(last.template.envio_dia,31);assert.equal(last.template.envio_hora,'23:59:00');
});

test('current defaults and Collections DTO are scoped to the selected authorized company',async t=>{
 await tx(t);await f.assume();const empty=await f.settings();assert.equal(empty.template,null);assert.ok(empty.defaults.subject.includes('{{empresa_nombre}}'));assert.equal(empty.subsidiary.cobros_nombre,'Synthetic Collections A');assert.equal(empty.subsidiary.cobros_correo,'synthetic-2@example.invalid');assert.equal(empty.subsidiary.cobros_telefono,'SYN-0001');assert.equal((await f.rows()).length,0);
 await f.assume();const first=await f.settings('save',input());await f.assume(4,5,2);const secondEmpty=await f.settings();assert.equal(secondEmpty.template,null);assert.equal(secondEmpty.subsidiary.cobros_nombre,'Synthetic Collections B');assert.equal(secondEmpty.subsidiary.cobros_telefono,'SYN-0002');
 const second=await f.settings('save',input({subject:'Synthetic second company',day:31,time:'08:00'}));assert.equal(second.template.id_subsidiaria,2);await f.assume();assert.deepEqual(await f.settings(),first);assert.equal((await f.rows()).length,2);
});

test('current permission gate and original admin requirement both remain enforced',async t=>{
 await tx(t);await f.assume(1,1);await denied("select statement_settings('get','{}')",[],'P0001');await denied("select statement_settings('save',$1)",[input()],'P0001');
 await f.assume(1,2);await denied("select statement_settings('get','{}')");await denied("select statement_settings('save',$1)",[input()]);
 await f.assume(1,3);await denied("select statement_settings('get','{}')",[],'P0001');await denied("select statement_settings('save',$1)",[input()]);
 await f.assume();assert.equal((await f.settings()).subsidiary.name,'Synthetic statement company 1');
});

test('registered session device role and company revocation reject settings before mutation',async t=>{
 await tx(t);await f.assume();await f.settings('save',input());const before=await f.rows();
 for(const args of [[4,5,99,4],[4,5,1,1],[4,5,1,4,'99999999-0000-4000-8000-000000000099']]){await f.assume(...args);await denied("select statement_settings('save',$1)",[input({day:20})]);}
 await f.owner();await f.db.exec('delete from user_roles where user_id=4 and role_id=5');await f.assume();await denied("select statement_settings('save',$1)",[input({day:20})]);
 await f.owner();await f.db.exec('insert into user_roles(user_id,role_id)values(4,5);delete from user_subsidiaries where user_id=4 and subsidiary_id=1');await f.assume();await denied("select statement_settings('save',$1)",[input({day:20})]);
 await f.owner();await f.db.exec('insert into user_subsidiaries(user_id,subsidiary_id)values(4,1);update users set is_active=false where user_id=4');await f.assume();await denied("select statement_settings('save',$1)",[input({day:20})]);
 await f.owner();await f.db.exec('update users set is_active=true where user_id=4');assert.deepEqual(await f.rows(),before);await f.assume();assert.equal((await f.settings()).template.envio_dia,15);
});

test('settings patches preserve protected metadata and leave internal helpers closed',async t=>{
 await tx(t);const current=(await f.db.query("select oid::int oid,proowner::int owner,prosecdef,provolatile,proconfig,proacl::text acl from pg_proc where oid='statement_settings(text,jsonb)'::regprocedure")).rows[0];assert.deepEqual(current,f.protectedDescriptor);assert.equal(current.prosecdef,true);
 assert.equal(await f.value("select has_function_privilege('authenticated','statement_settings(text,jsonb)','execute')value"),true);
 for(const role of ['anon','service_role'])assert.equal(await f.value("select has_function_privilege($1,'statement_settings(text,jsonb)','execute')value",[role]),false);
 for(const role of ['anon','authenticated','service_role'])assert.equal(await f.value("select has_function_privilege($1,'statement_schedule_due(integer,time,timestamp)','execute')value",[role]),false);
 for(const signature of ['public.statement_schedule()','public.statement_snapshot(bigint,bigint,date)','public.statement_send(bigint,date,text,uuid,bigint)','public.statement_claim()'])assert.equal(await f.value('select to_regprocedure($1)is null value',[signature]),true);
 await f.assume();await denied('update configuraciones_correos set envio_dia=20');await denied('select report_delivery_private.statement_default_template()');
});

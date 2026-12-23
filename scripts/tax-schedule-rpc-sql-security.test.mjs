import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {readFile} from 'node:fs/promises';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedTaxScheduleDatabase,assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql,migration,targets}=await import('./fixtures/isolated-tax-schedule-rpc-security.mjs');
let db,baseline,reviewed,manifest;
before(async()=>{({db,baseline,reviewed,manifest}=await isolatedTaxScheduleDatabase());});
after(async()=>{if(db)await db.close();});
const event='20000000-0000-4000-8000-000000000001',foreignEvent='20000000-0000-4000-8000-000000000002';
const obligation='10000000-0000-4000-8000-000000000001',newId='30000000-0000-4000-8000-000000000001';
const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.value;
const tax=(action,payload={})=>value('select tax_obligation_catalog_manage($1,$2) value',[action,payload]);
const calendar=(action,payload={})=>value('select tax_calendar_manage($1,$2) value',[action,payload]);
const schedule=(action,payload={})=>value('select scheduled_report_manage($1,$2) value',[action,payload]);
const document=id=>value('select tax_calendar_document($1) value',[id]);
const taxPayload=(overrides={})=>({countryId:1,code:'NEW',name:'Synthetic new obligation',frequency:'monthly',...overrides});
const eventPayload=(overrides={})=>({subsidiaryId:1,taxTypeCode:'DEMO',period:'2026-11',dueDate:'2026-11-30',...overrides});
const schedulePayload=(overrides={})=>({name:'Synthetic new schedule',report:'AR',frequency:'WEEKLY',weekday:1,monthDay:1,time:'08:00',cutoff:'SEND_DATE',recipients:['synthetic@example.invalid'],format:'CSV',active:false,...overrides});
async function tx(t){await beginIsolatedCase(db,t);}
async function deny(sql,params=[],code='42501'){await deniedSql(db,sql,params,code);}
async function flags(role,resource,{view=true,create=false,edit=false,delete:remove=false}={}){await db.exec('reset role');await db.query('update role_access_matrix set can_view=$3,can_create=$4,can_edit=$5,can_delete=$6 where role_id=$1 and resource_key=$2',[role,resource,view,create,edit,remove]);}
async function removeOperational(role,code){await db.exec('reset role');await db.query('delete from role_permissions where role_id=$1 and permission_id=(select permission_id from permissions where code=$2)',[role,code]);}

test('exact reviewed bodies preserve OIDs, owners, signatures/defaults and volatility while closing only user RPC ACLs',async t=>{
 await tx(t);assert.equal(reviewed.length,4);assert.ok(manifest.length>=35);
 for(const original of baseline){
  const current=(await db.query('select p.oid::text,pg_get_function_arguments(p.oid) arguments,pg_get_function_result(p.oid) result,l.lanname language,proowner::text owner,proowner::regrole::text owner_name,provolatile,proisstrict,prosecdef,proparallel,proleakproof,procost,prorows,prosupport::regproc::text support,pronargdefaults,pg_get_expr(proargdefaults,0) defaults,proconfig,prosrc from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=$1::oid',[original.oid])).rows[0];
  for(const property of['oid','arguments','result','language','owner','owner_name','provolatile','proisstrict','prosecdef','proparallel','proleakproof','procost','prorows','support','pronargdefaults','defaults'])assert.equal(current[property],original[property],property);
  assert.deepEqual(original.proconfig,['search_path=public, pg_temp']);assert.deepEqual(current.proconfig,['search_path=pg_catalog, public, pg_temp']);
  const originalBody=current.prosrc.replace("found_event:=found;\n  perform public.security_assert_role_access('tax:tax-calendar',case when found_event then 'edit' else 'create' end);",'found_event:=found;');
  assert.ok(originalBody.includes(original.prosrc.trim()),'Every original body statement must remain unchanged apart from the one reviewed calendar action gate');
 }
 assert.equal(reviewed.find(row=>row.signature==='scheduled_report_manage(text,jsonb)').bodyMd5,'b746b8d3f20f130ec65f51849d192d00');
 assert.match(baseline.find(row=>row.signature==='scheduled_report_manage(text,jsonb)').proacl,/service_role=X\//,'The real pre-migration service grant must be exercised, not assumed already closed');
 for(const signature of targets){
  for(const role of['anon','service_role'])assert.equal(await value('select has_function_privilege($1,$2,\'EXECUTE\') value',[role,'public.'+signature]),false);
  assert.equal(await value('select has_function_privilege(\'authenticated\',$1,\'EXECUTE\') value',['public.'+signature]),true);
 }
 for(const table of['scheduled_reports','scheduled_report_jobs','tax_calendar_events','tax_calendar_documents','tax_obligation_types','tax_calendar_email_templates'])assert.equal(await value('select has_table_privilege(\'authenticated\',$1,\'INSERT,UPDATE,DELETE\') value',[table]),false);
 assert.equal(await value("select has_function_privilege('authenticated','scheduled_report_manage_before_catalog(text,jsonb)','EXECUTE') value"),false);
});

test('unknown actions, malformed objects and invalid present identifiers fail closed without creation',async t=>{
 await tx(t);await assumeSecurityUser(db,1,1,1);
 for(const name of['scheduled_report_manage','tax_obligation_catalog_manage','tax_calendar_manage']){
  for(const action of['unknown','claim',null])await deny('select '+name+'($1,$2)',[action,{}],'22023');
  for(const payload of[null,[],1])await deny('select '+name+'(\'save\',$1)',[payload],'22023');
 }
 for(const id of[null,'',0,[],{},'../1','01','1e2','9007199254740992','9'.repeat(100)])for(const action of['save','toggle','delete'])await deny('select scheduled_report_manage($1,$2)',[action,{id}],'22023');
 for(const id of[null,'',1,{},[],'invalid',newId.replaceAll('-','')])for(const name of['tax_obligation_catalog_manage','tax_calendar_manage'])await deny('select '+name+'(\'save\',$1)',[{id}],'22023');
 for(const name of['scheduled_report_manage','tax_obligation_catalog_manage','tax_calendar_manage'])await deny('select '+name+'(\'delete\',\'{}\')',[],'22023');
});

test('anonymous and service roles cannot call user RPCs even with retained synthetic actor claims',async t=>{
 await tx(t);await assumeSecurityUser(db,1,1,1);
 for(const role of['anon','service_role']){
  await db.exec('reset role;set role '+role);
  for(const name of['scheduled_report_manage','tax_obligation_catalog_manage','tax_calendar_manage'])await deny('select '+name+'(\'list\',\'{}\')');
  await deny('select tax_calendar_document($1)',[event]);
 }
 await assumeSqlRole(db,'authenticated');
 for(const name of['scheduled_report_manage','tax_obligation_catalog_manage','tax_calendar_manage'])await deny('select '+name+'(\'list\',\'{}\')');
 await deny('select tax_calendar_document($1)',[event]);
});

test('action flags never substitute for view and operational permissions never substitute for the exact A06 resource',async t=>{
 await tx(t);
 for(const resource of['reports:scheduled-reports','tax:tax-obligations','tax:tax-calendar'])await flags(1,resource,{view:false,create:true,edit:true,delete:true});
 await assumeSecurityUser(db,1,1,1);
 for(const name of['scheduled_report_manage','tax_obligation_catalog_manage','tax_calendar_manage'])await deny('select '+name+'(\'save\',$1)',[name==='scheduled_report_manage'?schedulePayload():name==='tax_calendar_manage'?eventPayload():taxPayload()]);
 for(const name of['scheduled_report_manage','tax_obligation_catalog_manage','tax_calendar_manage'])await deny('select '+name+'(\'list\',\'{}\')');
 await deny('select tax_calendar_document($1)',[event]);await deny('select tax_obligation_catalog_manage(\'calendar-options\',\'{}\')');
});

test('unassigned roles, inactive users, wrong devices and revoked sessions stay closed',async t=>{
 await tx(t);
 await db.exec("insert into role_access_matrix select 4,resource_key,true,true,true,true from role_access_matrix where role_id=1");
 await assumeSecurityUser(db,1,4,1);await deny("select tax_calendar_manage('options','{}')");
 await assumeSecurityUser(db,1,1,1,2);await deny("select scheduled_report_manage('list','{}')");
 await db.exec('reset role;update users set is_active=false where user_id=1');await assumeSecurityUser(db,1,1,1);await deny("select tax_obligation_catalog_manage('options','{}')");
 await db.exec('reset role;update users set is_active=true where user_id=1;set role service_role');await db.query('select security_revoke_user_sessions(1)');
 await assumeSecurityUser(db,1,1,1);await deny("select tax_calendar_manage('options','{}')");
});

test('scheduled reader retains scoped list but cannot create/edit/toggle/delete',async t=>{
 await tx(t);await flags(1,'reports:scheduled-reports');await assumeSecurityUser(db,1,1,1);
 const list=await schedule('list');assert.equal(Number(list.company.id),1);assert.deepEqual(list.schedules.map(row=>Number(row.id)),[1]);assert.equal(list.reports.length,18);
 for(const[action,payload]of[['save',schedulePayload()],['save',schedulePayload({id:1,revision:1})],['toggle',{id:1,revision:1,active:false}],['delete',{id:1,revision:1}]])await deny('select scheduled_report_manage($1,$2)',[action,payload]);
});

test('schedule create-only creates without gaining edit/toggle/delete',async t=>{
 await tx(t);await assumeSecurityUser(db,1,1,1);const created=await schedule('save',schedulePayload());assert.ok(Number(created.id)>2);assert.equal(created.name,'Synthetic new schedule');
 await deny('select scheduled_report_manage(\'save\',$1)',[schedulePayload({id:created.id,revision:1})]);
 await deny('select scheduled_report_manage(\'toggle\',$1)',[{id:created.id,revision:1,active:true}]);await deny('select scheduled_report_manage(\'delete\',$1)',[{id:created.id,revision:1}]);
});

test('schedule edit-only preserves revision, option validation and toggle, with no create or foreign target',async t=>{
 await tx(t);await assumeSecurityUser(db,1,2,1);
 const edited=await schedule('save',schedulePayload({id:'1',revision:1,name:'Synthetic edited schedule',reportOptions:{bookId:1},periodMode:'MONTH_TO_DATE'}));assert.equal(edited.revision,2);assert.equal(edited.period_mode,'MONTH_TO_DATE');
 const toggled=await schedule('toggle',{id:1,revision:2,active:true});assert.equal(toggled.revision,3);assert.equal(toggled.active,true);
 await deny('select scheduled_report_manage(\'save\',$1)',[schedulePayload()]);
 await deny('select scheduled_report_manage(\'save\',$1)',[schedulePayload({id:2,revision:1})],'P0001');
 await deny('select scheduled_report_manage(\'save\',$1)',[schedulePayload({id:1,revision:3,reportOptions:{bookId:2}})],'P0001');
 await deny('select scheduled_report_manage(\'toggle\',$1)',[{id:1,revision:1,active:false}],'P0001');
});

test('schedule delete-only archives and cancels pending work while preserving history and unrelated schedules',async t=>{
 await tx(t);await db.exec("insert into scheduled_report_jobs(schedule_id,subsidiary_id,occurrence,cutoff,recipient,configuration)values(1,1,now(),current_date,'synthetic@example.invalid','{}')");
 await assumeSecurityUser(db,1,3,1);const removed=await schedule('delete',{id:1,revision:1});assert.equal(removed.archived,true);assert.equal(removed.active,false);
 await deny('select scheduled_report_manage(\'toggle\',$1)',[{id:1,revision:2,active:true}]);
 await db.exec('reset role');assert.equal(await value('select count(*)::int value from scheduled_reports'),2);assert.equal(await value('select status value from scheduled_report_jobs where schedule_id=1'),'CANCELADO');
});

test('existing operational and company requirements still deny a role with all matrix actions',async t=>{
 await tx(t);await flags(1,'reports:scheduled-reports',{create:true,edit:true,delete:true});await removeOperational(1,'REPORT_SCHEDULE_MANAGE');await assumeSecurityUser(db,1,1,1);await deny("select scheduled_report_manage('list','{}')");
 await db.exec('reset role;delete from user_company_sessions where user_id=1');await assumeSecurityUser(db,1,2,null);await deny("select scheduled_report_manage('list','{}')");
 await removeOperational(2,'tax_calendar.manage');await assumeSecurityUser(db,1,2,1);await deny('select tax_obligation_catalog_manage(\'save-template\',$1)',[{countryId:1,kind:'reminder',subjectTemplate:'Synthetic subject',bodyTemplate:'Synthetic body for template'}]);
});

test('tax create-only inserts without granting edit, delete or template-upsert',async t=>{
 await tx(t);await assumeSecurityUser(db,1,1,1);const created=await tax('save',taxPayload());assert.match(created.id,/^[a-f0-9-]{36}$/);
 await deny('select tax_obligation_catalog_manage(\'save\',$1)',[taxPayload({id:created.id})]);await deny('select tax_obligation_catalog_manage(\'delete\',$1)',[{id:created.id}]);
 await deny('select tax_obligation_catalog_manage(\'save-template\',$1)',[{countryId:1,kind:'reminder',subjectTemplate:'Synthetic subject',bodyTemplate:'Synthetic body for template'}]);
});

test('tax edit-only edits existing obligations and templates while used-code and source-country rules remain',async t=>{
 await tx(t);await assumeSecurityUser(db,1,2,1);
 assert.equal((await tax('save',taxPayload({id:obligation,code:'DEMO',name:'Synthetic renamed obligation'}))).success,true);
 assert.equal((await tax('save-template',{countryId:1,kind:'reminder',subjectTemplate:'Synthetic subject',bodyTemplate:'Synthetic body for template'})).success,true);
 await deny('select tax_obligation_catalog_manage(\'save\',$1)',[taxPayload()]);await deny('select tax_obligation_catalog_manage(\'delete\',$1)',[{id:obligation}]);
 await deny('select tax_obligation_catalog_manage(\'save\',$1)',[taxPayload({id:obligation,code:'CHANGED'})],'P0001');
 await db.exec('reset role;insert into user_roles(user_id,role_id)values(3,2)');await assumeSecurityUser(db,3,2,1);
 await deny('select tax_obligation_catalog_manage(\'save\',$1)',[taxPayload({id:obligation,code:'DEMO',countryId:2})]);
});

test('tax delete-only removes unused obligations but preserves used-code protection and cannot save',async t=>{
 await tx(t);await db.exec("insert into tax_obligation_types(id,country_id,code,name)values('30000000-0000-4000-8000-000000000001',1,'UNUSED','Synthetic unused obligation')");
 await assumeSecurityUser(db,1,3,1);assert.equal((await tax('delete',{id:newId})).success,true);
 await deny('select tax_obligation_catalog_manage(\'delete\',$1)',[{id:obligation}],'P0001');await deny('select tax_obligation_catalog_manage(\'save\',$1)',[taxPayload()]);
});

test('calendar-options uses calendar view without borrowing obligations permissions in either direction',async t=>{
 await tx(t);await flags(1,'tax:tax-obligations',{view:false});await assumeSecurityUser(db,1,1,1);assert.equal((await tax('calendar-options')).taxTypes.length,2);
 await deny("select tax_obligation_catalog_manage('options','{}')");
 await flags(1,'tax:tax-obligations');await flags(1,'tax:tax-calendar',{view:false});await assumeSecurityUser(db,1,1,1);assert.equal((await tax('options')).permissions.view,true);await deny("select tax_obligation_catalog_manage('calendar-options','{}')");
});

test('calendar create-only supports absent IDs and a new explicit upload UUID before generating metadata',async t=>{
 await tx(t);await assumeSecurityUser(db,1,1,1);const generated=await calendar('save',eventPayload());assert.match(generated.id,/^[a-f0-9-]{36}$/);
 const file={name:'synthetic.pdf',mimeType:'application/pdf',size:16,storagePath:'1/'+newId+'/synthetic.pdf'};
 const created=await calendar('save',eventPayload({id:newId,period:'2026-12',dueDate:'2026-12-31',documentType:'file_upload',file}));assert.equal(created.id,newId);
 await db.exec('reset role');assert.equal(await value('select count(*)::int value from tax_calendar_documents where event_id=$1',[newId]),1);assert.equal(await value('select count(*)::int value from tax_calendar_reminders where event_id=$1',[newId]),4);
 await assumeSecurityUser(db,1,1,1);await deny('select tax_calendar_manage(\'save\',$1)',[{id:event,notes:'Synthetic forbidden edit'}]);
});

test('calendar edit-only cannot create through a fresh explicit UUID and has no creation side effects',async t=>{
 await tx(t);await assumeSecurityUser(db,1,2,1);await deny('select tax_calendar_manage(\'save\',$1)',[eventPayload({id:newId})]);
 await deny('select tax_calendar_manage(\'save\',$1)',[eventPayload()]);
 assert.equal((await calendar('save',{id:event,notes:'Synthetic edited notes'})).success,true);
 await db.exec('reset role');assert.equal(await value('select count(*)::int value from tax_calendar_events where id=$1',[newId]),0);assert.equal(await value('select count(*)::int value from tax_calendar_reminders where event_id=$1',[newId]),0);
 assert.equal(await value('select notes value from tax_calendar_events where id=$1',[event]),'Synthetic edited notes');
});

test('calendar edit retains the existing filing-only workflow and denies structural edits without manage',async t=>{
 await tx(t);await removeOperational(2,'tax_calendar.manage');await assumeSecurityUser(db,1,2,1);
 const file={name:'synthetic-replacement.pdf',mimeType:'application/pdf',size:16,storagePath:'1/'+event+'/synthetic-replacement.pdf'};
 assert.equal((await calendar('save',{id:event,documentType:'file_upload',file})).success,true);
 await deny('select tax_calendar_manage(\'save\',$1)',[{id:event,dueDate:'2026-11-02'}]);
});

test('foreign calendar targets and destinations retain membership scope even with exact edit/create',async t=>{
 await tx(t);await db.exec('insert into user_roles(user_id,role_id)values(3,2)');await assumeSecurityUser(db,3,2,1);
 await deny('select tax_calendar_manage(\'save\',$1)',[{id:foreignEvent,notes:'Synthetic forbidden edit'}]);
 await deny('select tax_calendar_manage(\'save\',$1)',[{id:event,subsidiaryId:2}]);
 await assumeSecurityUser(db,3,1,1);await deny('select tax_calendar_manage(\'save\',$1)',[eventPayload({subsidiaryId:2})]);
 await assumeSecurityUser(db,1,1,1);assert.equal((await calendar('save',eventPayload({subsidiaryId:2}))).success,true,'Existing multi-company calendar membership behavior remains');
});

test('calendar reader can list/get/document/mark own notifications but cannot mutate events',async t=>{
 await tx(t);await flags(1,'tax:tax-calendar');await db.exec("insert into tax_calendar_notifications(event_id,subsidiary_id,user_id,kind,title,message,deep_link,dedupe_key)values('"+event+"',1,1,'reminder','Synthetic','Synthetic','/synthetic','one'),('"+event+"',1,2,'reminder','Synthetic','Synthetic','/synthetic','two')");
 await assumeSecurityUser(db,1,1,1);assert.equal((await calendar('options')).permissions.view,true);assert.equal((await calendar('get',{id:event})).event.id,event);assert.equal((await document(event)).eventId,event);assert.ok(await calendar('list'));
 assert.equal((await calendar('mark-read',{all:true})).updated,1);
 await deny('select tax_calendar_manage(\'save\',$1)',[eventPayload()]);await deny('select tax_calendar_manage(\'delete\',$1)',[{id:event}]);
 await db.exec('reset role');assert.equal(await value('select count(*)::int value from tax_calendar_notifications where user_id=2 and read_at is null'),1);
});

test('calendar delete-only deletes through the original cascades without edit/create',async t=>{
 await tx(t);await assumeSecurityUser(db,1,3,1);assert.equal((await calendar('delete',{id:event})).success,true);
 await deny('select tax_calendar_manage(\'save\',$1)',[eventPayload()]);
 await db.exec('reset role');assert.equal(await value('select count(*)::int value from tax_calendar_documents where event_id=$1',[event]),0);assert.equal(await value('select count(*)::int value from tax_calendar_events'),1);
});

test('administrator bypass of resource flags still preserves operational scope and foreign-company restrictions',async t=>{
 await tx(t);await assumeSecurityUser(db,4,5,1);assert.equal((await tax('options')).permissions.view,true);assert.equal((await schedule('save',schedulePayload())).name,'Synthetic new schedule');
 assert.equal((await calendar('save',eventPayload())).success,true);assert.equal((await document(event)).fileName,'synthetic.pdf');
 await deny('select scheduled_report_manage(\'toggle\',$1)',[{id:2,revision:1,active:false}],'P0001');
});

test('drift in the last reviewed body rolls back earlier wrapping and unrelated worker/helper metadata is unchanged',async()=>{
 const other=await isolatedTaxScheduleDatabase({apply:false});
 try{
  const before=(await other.db.query("select oid,md5(prosrc) body,proacl::text,proconfig from pg_proc where pronamespace='public'::regnamespace order by oid")).rows;
  const source=await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8');
  await other.db.exec(source);
  const targetOids=new Set(other.baseline.map(row=>Number(row.oid)));
  const after=(await other.db.query("select oid,md5(prosrc) body,proacl::text,proconfig from pg_proc where pronamespace='public'::regnamespace order by oid")).rows;
  assert.deepEqual(after.filter(row=>!targetOids.has(Number(row.oid))),before.filter(row=>!targetOids.has(Number(row.oid))));
  // A separate original fixture tests transaction-wide drift refusal below.
 }finally{await other.db.close();}
 const drift=await isolatedTaxScheduleDatabase({apply:false});
 try{
  const definitions=await import('./fixtures/isolated-tax-schedule-rpc-security.mjs').then(module=>module.sourceDefinitions());
  const last=definitions.reviewed.find(item=>item.signature==='tax_calendar_document(uuid)');
  await drift.db.exec(last.sql.replace('return jsonb_build_object','-- Synthetic drift marker\n  return jsonb_build_object'));
  const before=(await drift.db.query("select oid,md5(prosrc) body,proacl::text,proconfig from pg_proc where oid=any($1::regprocedure[])order by oid",[targets.map(value=>'public.'+value)])).rows;
  const source=await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8');
  await assert.rejects(()=>drift.db.exec(source),/Reviewed user RPC definition changed/);
  const after=(await drift.db.query("select oid,md5(prosrc) body,proacl::text,proconfig from pg_proc where oid=any($1::regprocedure[])order by oid",[targets.map(value=>'public.'+value)])).rows;
  assert.deepEqual(after,before,'The DO block must roll back its earlier wrappers and ACL changes when the final fingerprint fails');
 }finally{await drift.db.close();}
});

test('current schedule create-only preserves LOCAL, USD and omitted presentation currency with book and bank options',async t=>{
 await tx(t);await assumeSecurityUser(db,1,1,1);
 for(const currency of['LOCAL','USD',undefined]){
  const reportOptions={bookId:1,bankAccountId:1,...(currency===undefined?{}:{presentationCurrency:currency})};
  const created=await schedule('save',schedulePayload({report:'balance-sheet',periodMode:'MONTH_TO_DATE',reportOptions}));
  assert.ok(Number(created.id)>2);assert.equal(created.report_kind,'balance-sheet');assert.equal(created.period_mode,'MONTH_TO_DATE');
  assert.deepEqual(created.report_options,reportOptions);assert.equal(Object.hasOwn(created.report_options,'presentationCurrency'),currency!==undefined);
 }
});

test('current schedule edit-only preserves presentation choices without gaining create or overwriting unrelated options',async t=>{
 await tx(t);await assumeSecurityUser(db,1,2,1);let revision=1;
 for(const currency of['USD','LOCAL',undefined]){
  const reportOptions={bookId:1,bankAccountId:1,...(currency===undefined?{}:{presentationCurrency:currency})};
  const edited=await schedule('save',schedulePayload({id:1,revision,report:'income-statement',periodMode:'LAST_30_DAYS',reportOptions}));
  revision++;assert.equal(edited.revision,revision);assert.equal(edited.report_kind,'income-statement');assert.equal(edited.period_mode,'LAST_30_DAYS');assert.deepEqual(edited.report_options,reportOptions);
 }
 await deny('select scheduled_report_manage(\'save\',$1)',[schedulePayload({report:'balance-sheet',reportOptions:{presentationCurrency:'USD'}})]);
});

test('current presentation validator rejects unsupported currencies and USD report kinds before any synthetic schedule write',async t=>{
 await tx(t);
 await db.exec(`create sequence p154_synthetic_schedule_write_attempts;
  create function p154_record_synthetic_schedule_write()returns trigger language plpgsql as $$begin perform nextval('p154_synthetic_schedule_write_attempts');return new;end$$;
  create trigger p154_synthetic_schedule_write before insert or update on scheduled_reports for each row execute function p154_record_synthetic_schedule_write();`);
 const before=(await db.query('select to_jsonb(s) value from scheduled_reports s order by id')).rows;
 for(const role of[1,2]){
  await assumeSecurityUser(db,1,role,1);
  for(const [report,presentationCurrency]of[['balance-sheet','EUR'],['AR','USD']])await deny('select scheduled_report_manage(\'save\',$1)',[schedulePayload({...(role===2?{id:1,revision:1}:{}),report,reportOptions:{bookId:1,bankAccountId:1,presentationCurrency}})],'22023');
 }
 await db.exec('reset role');
 assert.equal(await value('select is_called value from p154_synthetic_schedule_write_attempts'),false,'Non-transactional sequence detects even a write attempt later rolled back to the denial savepoint');
 assert.deepEqual((await db.query('select to_jsonb(s) value from scheduled_reports s order by id')).rows,before);
});

test('reviewed function header and ACL drift refuse migration before accepting a changed deployment contract',async()=>{
 const original=await isolatedTaxScheduleDatabase({apply:false});
 try{
  const {sourceDefinitions}=await import('./fixtures/isolated-tax-schedule-rpc-security.mjs'),sources=await sourceDefinitions(),document=sources.reviewed.find(row=>row.signature==='tax_calendar_document(uuid)');
  assert.equal(document.sql.split('(p_event_id uuid)').length,2);
  const migrationSql=await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8');
  const variants=[
   ['extra GUC',"alter function tax_calendar_document(uuid) set work_mem='4MB'"],
   ['search path','alter function tax_calendar_document(uuid) set search_path=public,pg_temp,pg_catalog'],
   ['argument default',document.sql.replace('(p_event_id uuid)','(p_event_id uuid default null)')],
   ['owner','create role p154_synthetic_owner;alter function tax_calendar_document(uuid) owner to p154_synthetic_owner'],
   ['volatility','alter function tax_calendar_document(uuid) volatile'],
   ['strictness','alter function tax_calendar_document(uuid) strict'],
   ['parallel','alter function tax_calendar_document(uuid) parallel safe'],
   ['leakproof','alter function tax_calendar_document(uuid) leakproof'],
   ['cost','alter function tax_calendar_document(uuid) cost 99'],
   ['extra anon execute','grant execute on function tax_calendar_document(uuid) to anon'],
   ['public execute','grant execute on function tax_calendar_document(uuid) to public'],
   ['grant option','grant execute on function tax_calendar_document(uuid) to authenticated with grant option'],
   ['missing authenticated execute','revoke execute on function tax_calendar_document(uuid) from authenticated']
  ];
  for(const[label,drift]of variants){
   await original.db.exec('begin');
   try{await original.db.exec(drift);await assert.rejects(()=>original.db.exec(migrationSql),/Reviewed user RPC (?:definition|ACL) changed/,label);}
   finally{await original.db.exec('rollback');}
  }
 }finally{await original.db.close();}
});

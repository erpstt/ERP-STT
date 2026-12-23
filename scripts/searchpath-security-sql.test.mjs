if(process.argv.length!==2){process.stderr.write('Isolated SQL tests accept no arguments.\n');process.exit(2);}
const [{default:assert},{test,before,after}]=await Promise.all([import('node:assert/strict'),import('node:test')]);
const {isolatedSearchpathDatabase,targets,fingerprints}=await import('./fixtures/setup-searchpath-security.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedSearchpathDatabase();db=runtime.db;});
after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
const apply=()=>db.exec(runtime.migrationSql);
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
async function rejected(sql,args=[],code='42501',pattern){
 await db.exec('savepoint expected_error');
 try{await assert.rejects(db.query(sql,args),e=>e.code===code&&(!pattern||pattern.test(e.message)));}
 finally{await db.exec('rollback to savepoint expected_error;release savepoint expected_error');}
}
async function rejectedMigration(pattern){
 await db.exec('savepoint migration_error');
 try{await assert.rejects(apply(),e=>e.code==='55000'&&pattern.test(e.message));}
 finally{await db.exec('rollback to savepoint migration_error;release savepoint migration_error');}
}
const routines=async()=>(await db.query(`select p.oid::text oid,p.oid::regprocedure::text signature,to_jsonb(p) metadata from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','auth') order by p.oid`)).rows;
const dependencies=async()=>(await db.query(`select to_jsonb(d) metadata from pg_catalog.pg_depend d where (d.classid='pg_proc'::regclass and d.objid=any($1::regprocedure[]))or(d.refclassid='pg_proc'::regclass and d.refobjid=any($1::regprocedure[]))order by d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype`,[targets])).rows;
const triggers=async()=>(await db.query('select to_jsonb(t) metadata from pg_catalog.pg_trigger t order by t.oid')).rows;
const privileges=async()=>(await db.query(`select jsonb_build_object('relations',(select jsonb_agg(jsonb_build_object('oid',c.oid,'owner',c.relowner,'acl',c.relacl,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity)order by c.oid)from pg_catalog.pg_class c),'schemas',(select jsonb_agg(to_jsonb(n)order by n.oid)from pg_catalog.pg_namespace n),'policies',(select jsonb_agg(to_jsonb(p)order by p.oid)from pg_catalog.pg_policy p),'roles',(select jsonb_agg(to_jsonb(r)order by r.oid)from pg_catalog.pg_roles r),'membership',(select jsonb_agg(to_jsonb(m)order by m.roleid,m.member)from pg_catalog.pg_auth_members m)) value`)).rows[0].value;
async function authContext(){
 await db.query(`select set_config('request.jwt.claims',$1,false)`,[JSON.stringify({session_id:'synthetic-session',sub:'synthetic-sub',synthetic_user_id:'7'})]);
 await db.query(`select set_config('request.headers',$1,false)`,[JSON.stringify({'x-forwarded-for':'192.0.2.9, 192.0.2.10'})]);await db.exec('set role authenticated');
}

test('fixture installs exact six current invoker bodies and three current audit caller bodies',async t=>{
 await tx(t);for(const[signature,hash]of Object.entries(fingerprints)){
  const row=(await db.query('select md5(prosrc) hash,prosecdef,proconfig from pg_proc where oid=$1::regprocedure',[signature])).rows[0];
  assert.equal(row.hash,hash);assert.equal(row.prosecdef,false);assert.equal(row.proconfig,null);
 }
 assert.equal(await value(`select md5(prosrc) value from pg_proc where oid='public.capture_row_audit()'::regprocedure`),'8773839fa0f03e93c4cbd39fb38f1d24');
});

test('only six proconfig fields change; OIDs, bodies, ACLs, every other routine attribute, dependencies, triggers and broader privileges stay exact',async t=>{
 await tx(t);const before=await routines(),deps=await dependencies(),attached=await triggers(),access=await privileges();await apply();const after=await routines();assert.equal(after.length,before.length);
 const targetOids=new Set((await db.query('select oid::text oid from pg_proc where oid=any($1::regprocedure[])',[targets])).rows.map(r=>r.oid));
 for(const prior of before){const current=after.find(r=>r.oid===prior.oid);assert.ok(current);
  if(targetOids.has(prior.oid)){const{proconfig:oldConfig,...oldMeta}=prior.metadata,{proconfig:newConfig,...newMeta}=current.metadata;assert.equal(oldConfig,null);assert.deepEqual(newConfig,['search_path=pg_catalog, pg_temp']);assert.deepEqual(newMeta,oldMeta);}
  else assert.deepEqual(current,prior);
 }
 assert.deepEqual(await dependencies(),deps);assert.deepEqual(await triggers(),attached);assert.deepEqual(await privileges(),access);runtime.boundary.assertClean();
});

test('fixed catalog lookup preserves ordered composite keys despite synthetic temporary catalog names',async t=>{
 await tx(t);await db.exec('create temp table pg_index as select * from pg_catalog.pg_index with no data;create temp table pg_attribute as select * from pg_catalog.pg_attribute with no data;set search_path=pg_temp,pg_catalog,public');
 assert.equal(await value(`select public.audit_primary_key('public.synthetic_subject'::regclass,'{"tenant_id":3,"id":8}'::jsonb) value`),null,'Synthetic unfixed direct call depends on caller path; no production escalation claim');
 await apply();assert.equal(await value(`select public.audit_primary_key('public.synthetic_subject'::regclass,'{"tenant_id":3,"id":8}'::jsonb) value`),'tenant_id=3,id=8');
 assert.equal(await value(`select public.audit_primary_key('public.synthetic_no_key'::regclass,'{"value":"x"}'::jsonb) value`),null);
});

test('session helper retains explicit session ID, sub fallback and missing claims under an unrelated caller path',async t=>{
 await tx(t);await apply();await db.exec('set search_path=pg_temp');
 for(const[claims,want]of [[{session_id:'synthetic-session',sub:'synthetic-sub'},'synthetic-session'],[{sub:'synthetic-sub'},'synthetic-sub'],[{},null]]){
  await db.query(`select pg_catalog.set_config('request.jwt.claims',$1,false)`,[JSON.stringify(claims)]);assert.equal(await value('select public.app_session_id() value'),want);
 }
});

test('IP helper preserves forwarded address precedence, IPv4/IPv6 and defensive null results',async t=>{
 await tx(t);await apply();await db.exec('set search_path=pg_temp');
 for(const[headers,want]of [[JSON.stringify({'x-forwarded-for':'192.0.2.9, 192.0.2.10','x-real-ip':'192.0.2.11'}),'192.0.2.9/32'],[JSON.stringify({'x-real-ip':'2001:db8::7'}),'2001:db8::7/128'],['invalid-json',null],[JSON.stringify({'x-real-ip':'invalid'}),null],['{}',null]]){
  await db.query(`select pg_catalog.set_config('request.headers',$1,false)`,[headers]);assert.equal(await value('select public.audit_request_ip()::text value'),want);
 }
});

test('report cutoff preserves Costa Rica boundaries, all rules/default and null occurrence',async t=>{
 await tx(t);await apply();await db.exec('set search_path=pg_temp');
 for(const[rule,want]of [['PREVIOUS_MONTH_END','2026-11-30'],['PREVIOUS_DAY','2026-12-21'],['SAME_DAY','2026-12-22'],[null,'2026-12-22']])assert.equal(await value(`select public.scheduled_report_cutoff($1,'2026-12-23T02:00:00Z'::timestamptz)::text value`,[rule]),want);
 assert.equal(await value(`select public.scheduled_report_cutoff('PREVIOUS_DAY',null)::text value`),null);
 for(const role of ['anon','authenticated']){await db.exec('set role '+role);await rejected(`select public.scheduled_report_cutoff('PREVIOUS_DAY',now())`);await db.exec('reset role');}
 await db.exec('set role service_role');assert.equal(await value(`select public.scheduled_report_cutoff('PREVIOUS_DAY','2026-12-23T02:00:00Z')::text value`),'2026-12-21');
});

test('actual immutable trigger continues to deny authenticated update and delete without changing rows',async t=>{
 await tx(t);await apply();await db.exec('set role authenticated');await rejected(`update public.synthetic_immutable set value='changed'`,[],'P0001',/inmutable/);await rejected('delete from public.synthetic_immutable',[],'P0001',/inmutable/);
 assert.deepEqual((await db.query('select * from public.synthetic_immutable')).rows,[{id:1,value:'preserved'}]);
});

test('actual truncate rejection trigger preserves rows for authenticated callers',async t=>{
 await tx(t);await apply();await db.exec('set role authenticated');await rejected('truncate public.synthetic_no_truncate',[],'P0001',/TRUNCATE/);assert.equal(await value('select count(*)::int value from public.synthetic_no_truncate'),1);
});

test('current audit caller still records authenticated insert with exact entity key, synthetic actor, IP and session while direct log reads remain denied',async t=>{
 await tx(t);await apply();await authContext();await db.exec(`insert into public.synthetic_subject values(1,8,'before','synthetic-sensitive-before')`);await rejected('select * from public.audit_log');await db.exec('reset role');
 const row=(await db.query('select user_id,action,entity_key,session_id,ip_address::text ip from public.audit_log')).rows[0];assert.deepEqual(row,{user_id:7,action:'CREACION',entity_key:'tenant_id=1,id=8',session_id:'synthetic-session',ip:'192.0.2.9/32'});
});

test('current audit caller retains ordinary change history and sensitive-field redaction on update',async t=>{
 await tx(t);await apply();await authContext();await db.exec(`insert into public.synthetic_subject values(1,8,'before','synthetic-sensitive-before');update public.synthetic_subject set value='after',password='synthetic-sensitive-after' where tenant_id=1 and id=8;reset role`);
 const rows=(await db.query('select field_name,old_value,new_value from public.change_log order by field_name')).rows;assert.deepEqual(rows,[{field_name:'password',old_value:'[REDACTADO]',new_value:'[REDACTADO]'},{field_name:'value',old_value:'before',new_value:'after'}]);
});

test('current audit caller retains redacted deleted-record snapshot and activity after delete',async t=>{
 await tx(t);await apply();await authContext();await db.exec(`insert into public.synthetic_subject values(1,8,'before','synthetic-sensitive-before');delete from public.synthetic_subject;reset role`);
 const tombstone=await value('select record_data_json::jsonb value from public.deleted_records');assert.equal(tombstone.password,'[REDACTADO]');assert.equal(tombstone.value,'before');assert.equal(await value(`select count(*)::int value from public.activity_log where user_id=7`),2);
});

test('actual fixed audit caller remains correct under caller temp catalog names after helper pinning',async t=>{
 await tx(t);await db.exec('create temp table pg_index as select * from pg_catalog.pg_index with no data;create temp table pg_attribute as select * from pg_catalog.pg_attribute with no data');await apply();await authContext();await db.exec(`set search_path=pg_temp,pg_catalog,public;insert into public.synthetic_subject values(2,9,'safe','synthetic-sensitive-before');reset role`);assert.equal(await value('select entity_key value from public.audit_log'),'tenant_id=2,id=9');
});

for(const signature of targets)test('NULL-config precondition aborts all changes when already configured: '+signature,async t=>{
 await tx(t);await db.exec('alter function '+signature+' set search_path=pg_catalog');const before=await routines();await rejectedMigration(/metadata changed/);assert.deepEqual(await routines(),before);
});

test('last helper body drift fails before any earlier helper is altered',async t=>{
 await tx(t);const item=runtime.captured.functions.find(f=>f.signature.startsWith('scheduled_report_cutoff('));assert.ok(item);await db.exec(item.definition.replace('AS $function$','AS $function$ ')+';');const before=await routines();await rejectedMigration(/metadata changed/);assert.deepEqual(await routines(),before);
});

test('SECURITY INVOKER and auxiliary metadata preconditions reject drift without other changes',async t=>{
 await tx(t);await db.exec('alter function public.audit_primary_key(regclass,jsonb) security definer');const before=await routines();await rejectedMigration(/metadata changed/);assert.deepEqual(await routines(),before);
});

test('an unexpected ACL grantee aborts before the six config changes',async t=>{
 await tx(t);await db.exec('create role unexpected_grantee;grant execute on function public.scheduled_report_cutoff(text,timestamptz) to unexpected_grantee');const before=await routines();await rejectedMigration(/ACL changed/);assert.deepEqual(await routines(),before);
});

test('a missing last helper aborts before the five remaining configs change',async t=>{
 await tx(t);await db.exec('drop function public.scheduled_report_cutoff(text,timestamptz)');const before=await routines();await rejectedMigration(/metadata changed/);assert.deepEqual(await routines(),before);
});

test('a real DDL event-trigger ACL drift makes postcondition roll back every config and that ACL change',async t=>{
 await tx(t);await db.exec(`create function public.synthetic_acl_drift()returns event_trigger language plpgsql as $$begin revoke execute on function public.app_session_id() from anon;end$$;
  create event trigger synthetic_acl_drift on ddl_command_end when tag in('ALTER FUNCTION')execute function public.synthetic_acl_drift();`);
 const before=await routines(),attached=await triggers();await rejectedMigration(/config-only postcondition/);assert.deepEqual(await routines(),before);assert.deepEqual(await triggers(),attached);
});

test('a real DDL event-trigger dependency/trigger drift rolls back every config and removed trigger',async t=>{
 await tx(t);await db.exec(`create function public.synthetic_trigger_drift()returns event_trigger language plpgsql as $$begin if exists(select 1 from pg_trigger where tgname='synthetic_immutable_guard')then drop trigger synthetic_immutable_guard on public.synthetic_immutable;end if;end$$;
  create event trigger synthetic_trigger_drift on ddl_command_end when tag in('ALTER FUNCTION')execute function public.synthetic_trigger_drift();`);
 const before=await routines(),attached=await triggers(),deps=await dependencies();await rejectedMigration(/dependency\/trigger postcondition/);assert.deepEqual(await routines(),before);assert.deepEqual(await triggers(),attached);assert.deepEqual(await dependencies(),deps);
});

test('a real nested ALTER FUNCTION with an incorrect path fails postcondition and restores all six original configs',async t=>{
 await tx(t);await db.exec(`create function public.synthetic_path_drift()returns event_trigger language plpgsql as $$begin
  if current_setting('synthetic.searchpath_drift_once',true)is distinct from '1'then
   perform set_config('synthetic.searchpath_drift_once','1',true);
   alter function public.app_session_id()set search_path=public;
  end if;end$$;
  create event trigger synthetic_path_drift on ddl_command_end when tag in('ALTER FUNCTION')execute function public.synthetic_path_drift();`);
 const before=await routines(),deps=await dependencies();await rejectedMigration(/config-only postcondition/);assert.deepEqual(await routines(),before);assert.deepEqual(await dependencies(),deps);
});

test('reapplication rejects the changed baseline and preserves the completed config-only state',async t=>{
 await tx(t);await apply();const before=await routines();await rejectedMigration(/metadata changed/);assert.deepEqual(await routines(),before);
});

import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedConsolidationInternalHelperDatabase,targets}=await import('./fixtures/setup-consolidation-internal-helper-acl.mjs');
const {assumeSecurityUser}=await import('./fixtures/isolated-security-user-db-test.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedConsolidationInternalHelperDatabase();db=runtime.db;});
after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.value;
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
const apply=async()=>{await db.exec('reset role');await db.exec(runtime.migrationSql);};
async function denied(sql,params=[],code='42501'){
 await db.exec('savepoint expected_denial');
 try{await assert.rejects(db.query(sql,params),error=>error.code===code);}
 finally{await db.exec('rollback to savepoint expected_denial;release savepoint expected_denial');}
}
async function deniedMigration(message){
 await db.exec('savepoint failed_migration');
 try{await assert.rejects(db.exec(runtime.migrationSql),error=>error.code==='55000'&&(!message||message.test(error.message)));}
 finally{await db.exec('rollback to savepoint failed_migration;release savepoint failed_migration');}
}
const helperCalls=['select public.consolidation_holding_subsidiary_id() value',"select public.consolidation_translation_adjustment(1,'2026-10',2,1,100,0,0,0) value"];
const routineMetadata=async()=>(await db.query('select p.oid::text oid,p.oid::regprocedure::text signature,to_jsonb(p) metadata from pg_proc p where p.oid=any($1::regprocedure[]) order by p.oid::regprocedure::text',[targets])).rows;
const allPublicMetadata=async()=>(await db.query("select p.oid::text oid,p.oid::regprocedure::text signature,to_jsonb(p) metadata from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','consolidation_private') order by p.oid")).rows;
const accessMetadata=async()=>(await db.query("select c.oid::text oid,c.relname,c.relacl::text, c.relrowsecurity,c.relforcerowsecurity,(select jsonb_agg(to_jsonb(p)order by p.oid)from pg_policy p where p.polrelid=c.oid)policies from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'and c.relkind in('r','p')order by c.oid")).rows;

test('synthetic baseline demonstrates the exact old read capability without touching a live project',async t=>{
 await tx(t);await db.exec('set role anon');
 assert.equal(await value(helperCalls[0]),1);assert.equal(Number(await value(helperCalls[1])),0.2);
 await denied('select * from public.subsidiaries');await denied('select * from public.consolidated_exchange_rates');
});

test('only the two EXECUTE ACLs change; OIDs, bodies, all other routine metadata and table/schema privileges remain exact',async t=>{
 await tx(t);const before=await allPublicMetadata(),tables=await accessMetadata();
 const schemas=(await db.query('select n.oid::text oid,n.nspname,n.nspowner::text owner,n.nspacl::text acl from pg_namespace n order by n.oid')).rows;
 await apply();const after=await allPublicMetadata();assert.equal(after.length,before.length);
 const targetNames=new Set((await routineMetadata()).map(row=>row.signature));
 for(const prior of before){
  const current=after.find(row=>row.oid===prior.oid);assert.ok(current);
  if(targetNames.has(prior.signature)){
   const {proacl:oldAcl,...oldMetadata}=prior.metadata,{proacl:newAcl,...newMetadata}=current.metadata;
   assert.notDeepEqual(newAcl,oldAcl);assert.deepEqual(newMetadata,oldMetadata);
  }else assert.deepEqual(current,prior);
 }
 assert.deepEqual(await accessMetadata(),tables);
 assert.deepEqual((await db.query('select n.oid::text oid,n.nspname,n.nspowner::text owner,n.nspacl::text acl from pg_namespace n order by n.oid')).rows,schemas);
 for(const signature of targets){
  const acl=(await db.query('select a.grantee::regrole::text grantee,a.grantor::regrole::text grantor,a.privilege_type,a.is_grantable from pg_proc p cross join lateral aclexplode(p.proacl)a where p.oid=$1::regprocedure order by a.grantee',[signature])).rows;
  assert.deepEqual(acl.map(row=>row.grantee).sort(),['postgres','service_role']);
  assert.ok(acl.every(row=>row.grantor==='postgres'&&row.privilege_type==='EXECUTE'&&!row.is_grantable));
 }
 runtime.boundary.assertClean();
});

test('anonymous and authenticated direct calls are denied, including authenticated callers retaining valid operator claims',async t=>{
 await tx(t);await apply();
 for(const role of ['anon','authenticated']){
  await db.exec('reset role;set role '+role);for(const sql of helperCalls)await denied(sql);
 }
 await assumeSecurityUser(db,1,1,1);for(const sql of helperCalls)await denied(sql);
});

test('owner and existing service-role helper access preserve exactly the same synthetic results',async t=>{
 await tx(t);const before=[];for(const sql of helperCalls)before.push(await value(sql));await apply();
 for(const role of ['postgres','service_role']){
  await db.exec('reset role;set role '+role);const after=[];for(const sql of helperCalls)after.push(await value(sql));assert.deepEqual(after,before);
 }
});

test('real protected consolidation flow still initializes, translates, calculates, reports and publishes with separate permission',async t=>{
 await tx(t);await apply();await assumeSecurityUser(db,1,1,1);
 assert.equal((await value('select consolidation_options() value')).holding.id,1);
 const initialized=await value("select consolidation_init('2026-10') value");assert.equal(initialized.status,'VALIDADO');
 assert.equal((await value('select consolidation_translate($1) value',[initialized.id])).status,'CONVERTIDO');
 const processed=await value('select consolidation_process($1) value',[initialized.id]);assert.equal(processed.assets,0.2);assert.equal(processed.equity,0.2);
 await denied('select consolidation_publish($1)',[initialized.id]);
 await assumeSecurityUser(db,1,2,1);assert.equal((await value('select consolidation_publish($1) value',[initialized.id])).status,'PUBLICADO');
 assert.equal((await value('select consolidation_worksheet_data($1) value',[initialized.id])).rows.length,2);
});

test('current identity, complete company scope and active-role permissions continue to deny invalid operators',async t=>{
 await tx(t);await apply();
 for(const [user,role,company]of [[1,1,2],[3,1,1],[1,5,1],[2,4,1]]){
  await assumeSecurityUser(db,user,role,company);await denied('select consolidation_options()');
 }
 await assumeSecurityUser(db,1,3,1);await denied("select consolidation_init('2026-10')");
 await assumeSecurityUser(db,1,2,1);await denied("select consolidation_init('2026-10')");
 await db.exec("reset role;select set_config('request.jwt.claims','{}',false);set role authenticated");await denied('select consolidation_options()');
});

test('registered device/session revocation stays effective after helper closure',async t=>{
 await tx(t);await apply();await assumeSecurityUser(db,1,1,1,2);await denied('select consolidation_options()');
 await assumeSecurityUser(db,1,1,1);assert.ok(await value('select consolidation_options() value'));
 await db.exec('reset role;set role service_role');await db.query('select security_revoke_user_sessions(1)');
 await assumeSecurityUser(db,1,1,1);await denied('select consolidation_options()');
});

test('SQL dependencies and owner-only callers remain intact when direct user grants are removed',async t=>{
 await tx(t);await db.exec('create view public.fixture_holding_dependency as select public.consolidation_holding_subsidiary_id() as holding_id');
 const dependent=(await db.query("select to_jsonb(d) metadata from pg_depend d where refclassid='pg_proc'::regclass and refobjid='public.consolidation_holding_subsidiary_id()'::regprocedure order by d.classid,d.objid,d.objsubid")).rows;
 assert.ok(dependent.length>0);await apply();
 assert.equal(await value('select holding_id value from public.fixture_holding_dependency'),1);
 assert.deepEqual((await db.query("select to_jsonb(d) metadata from pg_depend d where refclassid='pg_proc'::regclass and refobjid='public.consolidation_holding_subsidiary_id()'::regprocedure order by d.classid,d.objid,d.objsubid")).rows,dependent);
});

test('a changed second helper body stops preflight before either ACL is changed',async t=>{
 await tx(t);const definition=await value('select pg_get_functiondef($1::regprocedure) value',[targets[1]]),marker='AS $function$';
 assert.equal(definition.split(marker).length,2);await db.exec(definition.replace(marker,marker+'\n-- Synthetic unreviewed drift'));
 const before=await routineMetadata();await deniedMigration(/metadata changed/);assert.deepEqual(await routineMetadata(),before);
});

test('changed SECURITY DEFINER metadata stops before either ACL is changed',async t=>{
 await tx(t);await db.exec('alter function '+targets[1]+' security invoker');
 const before=await routineMetadata();await deniedMigration(/metadata changed/);assert.deepEqual(await routineMetadata(),before);
});

test('an unexpected grantee or missing service grant is never silently overwritten',async t=>{
 await tx(t);
 for(const change of ['create role fixture_extra_reader;grant execute on function '+targets[1]+' to fixture_extra_reader','revoke execute on function '+targets[1]+' from service_role']){
  await db.exec('savepoint acl_drift');await db.exec(change);const before=await routineMetadata();
  await deniedMigration(/ACL changed/);assert.deepEqual(await routineMetadata(),before);await db.exec('rollback to savepoint acl_drift;release savepoint acl_drift');
 }
});

test('a postcondition failure inside real PostgreSQL rolls back both REVOKEs and injected metadata drift',async t=>{
 await tx(t);
 await db.exec("create function public.fixture_acl_postcondition_drift()returns event_trigger language plpgsql as $$begin alter function public.consolidation_holding_subsidiary_id()set search_path=pg_catalog,public,pg_temp;end$$;create event trigger fixture_acl_postcondition_drift on ddl_command_end when tag in('REVOKE')execute function public.fixture_acl_postcondition_drift()");
 const before=await routineMetadata();await deniedMigration(/non-ACL metadata changed/);assert.deepEqual(await routineMetadata(),before);
});

test('already changed ACL state is rejected on reapplication without broadening access or changing metadata',async t=>{
 await tx(t);await apply();const before=await routineMetadata();await deniedMigration(/ACL changed/);assert.deepEqual(await routineMetadata(),before);
});

import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';
export const migration='20261223073338_secure_consolidation_internal_helpers.sql';
export const targets=['public.consolidation_holding_subsidiary_id()','public.consolidation_translation_adjustment(bigint,character varying,bigint,bigint,numeric,numeric,numeric,numeric)'];
export const protectedFingerprints=Object.freeze({
  "consolidation_has_permission(text)": "77124da86212390ab98414f69f12c476",
  "consolidation_init(character varying)": "fd6857cc0a3323e6dfa385a2c73b439d",
  "consolidation_options()": "9244f6e29c7556c9cbd881556dd6536f",
  "consolidation_private.assert_access(text,text,text)": "8bf3936984ed03f640dd0153b0795ec8",
  "consolidation_private.assert_scope(text)": "e6e98ab6d3b4cb0bfe29d2c6b2976aa3",
  "consolidation_private.can_read_run(bigint)": "8b50eecd0bc4e62c6d441148e9674d97",
  "consolidation_private.lock_run(bigint,text,text)": "9c48a6808614fcf676fdf26609444ad5",
  "consolidation_process(bigint)": "067adb037e3e8560a97c99213562e971",
  "consolidation_publish(bigint)": "bcd9fc187fa88a10bff6ac6b50089de1",
  "consolidation_translate(bigint)": "72e3424a251f3eeea6441305adf10696",
  "consolidation_worksheet_data(bigint)": "829bab8a51c4be821a7d76204900c74d"
});
const read=async name=>{
 const url=new URL(name,import.meta.url),path=fileURLToPath(url),item=await lstat(path);
 assert.ok(item.isFile()&&!item.isSymbolicLink());assert.equal(await realpath(path),path);
 return (await readFile(url,'utf8')).replace(/\r\n/g,'\n');
};
export async function isolatedConsolidationInternalHelperDatabase(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const [{PGlite},{setupSessionBoundarySecurity},{functionsIn}]=await Promise.all([import('@electric-sql/pglite'),import('./setup-session-boundary-security.mjs'),import('./setup-audit-raw-security.mjs')]);
  db=new PGlite();await setupSessionBoundarySecurity(db);
  // Exact current gate replaces only its predecessor in this synthetic fixture;
  // never replay the historical production role matrix or its activation block.
  await db.exec(await read('./consolidation-internal-gate-current.sql'));
  const engine=await read('../../supabase/migrations/20260915110000_financial_consolidation_engine.sql');
  const boundaryIndex=engine.indexOf('\ninsert into permissions(');assert.ok(boundaryIndex>0);
  const tables=engine.slice(0,boundaryIndex);assert.equal((tables.match(/create table if not exists /g)??[]).length,3);assert.doesNotMatch(tables,/create policy|insert into|grant /i);
  await db.exec(tables);
  // Select only the four original calculations which the current C03 migration
  // moves to its private schema. No old public API/policy/data blocks run.
  for(const name of ['consolidation_translate','consolidation_process','consolidation_worksheet_data','consolidation_publish']){
   const definitions=functionsIn(engine).filter(item=>item.name===name);assert.equal(definitions.length,1);await db.exec(definitions[0].sql);
  }
  await db.exec(await read('./consolidation-internal-helper-current.sql'));
  await db.exec(`insert into permissions(code,module,description)values('ACC_CONSOLIDATION_RUN','Synthetic consolidation','Synthetic run'),('ACC_CONSOLIDATION_PUBLISH','Synthetic consolidation','Synthetic publish')on conflict(code)do nothing;
   insert into role_permissions(role_id,permission_id)select 1,permission_id from permissions where code='ACC_CONSOLIDATION_RUN'on conflict do nothing;
   insert into role_permissions(role_id,permission_id)select 2,permission_id from permissions where code='ACC_CONSOLIDATION_PUBLISH'on conflict do nothing;
   insert into role_permissions(role_id,permission_id)select 5,permission_id from permissions where code in('ACC_CONSOLIDATION_RUN','ACC_CONSOLIDATION_PUBLISH')on conflict do nothing;`);
  await db.exec('begin');await db.exec(await read('../../supabase/migrations/20261031011728_secure_financial_consolidation.sql'));await db.exec('commit');
  for(const[signature,expected]of Object.entries(protectedFingerprints)){
   const actual=(await db.query('select md5(prosrc) value from pg_proc where oid=$1::regprocedure',[signature])).rows[0]?.value;
   assert.equal(actual,expected,'Current protected consolidation function must match the metadata-only baseline: '+signature);
  }
  for(const signature of targets)await db.query('grant execute on function '+signature+' to public,anon,authenticated,service_role');
  const sql=await read('../../supabase/migrations/'+migration);
  return {db,boundary,migrationSql:sql,async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

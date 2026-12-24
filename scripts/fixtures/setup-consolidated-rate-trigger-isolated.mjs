import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

const source=name=>readFile(new URL(name,import.meta.url),'utf8').then(text=>text.replaceAll('\r\n','\n'));
const helperSignatures=['public.consolidation_holding_subsidiary_id()','public.consolidation_translation_adjustment(bigint,character varying,bigint,bigint,numeric,numeric,numeric,numeric)'];

// One synthetic database uses the real rate writers, automatic recalculation,
// current permission retirement, native session/device gate and helper ACLs.
// No provider, transport, reports or financial posting engine is exercised.
export async function setupConsolidatedRateTriggerIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const[{PGlite},{setupRateSecurity},{installRateCatalogReadOptimization},{assumeSecurityUser}]=await Promise.all([
   import('@electric-sql/pglite'),import('./setup-rate-security.mjs'),import('./rate-catalog-read-migration.mjs'),import('./isolated-security-user-db-test.mjs')
  ]);
  db=new PGlite();await setupRateSecurity(db);
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const value=async(sql,args=[])=>(await rows(sql,args))[0]?.value;
  // Retire only this real permission helper. The production role/matrix
  // preflight and unrelated activation blocks are not a synthetic fixture.
  const retirement=await source('../../supabase/migrations/20261102014321_activate_legacy_authorization_retirement_after_server.sql');
  const blocks=retirement.split('\n').filter(line=>line.startsWith('do $patch$')&&line.includes("oid='rate_security_private.allowed(text,text)'::regprocedure"));
  assert.equal(blocks.length,1,'One exact reviewed rate authorization retirement block');
  const allowedDefinition=await value("select pg_get_functiondef('rate_security_private.allowed(text,text)'::regprocedure)value");
  await db.exec(allowedDefinition.replaceAll('\r\n','\n'));
  await db.exec(blocks[0]);
  const deleteLegacy=retirement.split('\n').filter(line=>line==="delete from public.role_access_matrix where resource_key='legacy:all';");
  const forbidLegacy=retirement.split('\n').filter(line=>line==="alter table public.role_access_matrix add constraint no_legacy_authorization check(resource_key<>'legacy:all');");
  assert.equal(deleteLegacy.length,1);assert.equal(forbidLegacy.length,1);
  await db.exec(deleteLegacy[0]);await db.exec(forbidLegacy[0]);
  await db.exec(await source('./consolidation-internal-gate-current.sql'));
  await installRateCatalogReadOptimization(db);
  await db.exec(await source('./consolidation-internal-helper-current.sql'));
  // Reconstruct the reviewed pre-closure ACL once, then apply the complete real
  // guarded migration. Nothing reopens these helpers after this point.
  for(const signature of helperSignatures)await db.exec('grant execute on function '+signature+' to public,anon,authenticated,service_role');
  await db.exec('begin');
  try{await db.exec(await source('../../supabase/migrations/20261223073338_secure_consolidation_internal_helpers.sql'));await db.exec('commit');}
  catch(error){await db.exec('rollback');throw error;}
  await db.exec("update subsidiaries set name=case when subsidiary_id=1 then'STT Group Synthetic Latin American'else'Synthetic rate company '||subsidiary_id end");
  const owner=()=>db.exec('reset role');
  const assume=(user=1,role=1,company=1,device=user)=>assumeSecurityUser(db,user,role,company,device);
  const list=catalog=>value('select public.exchange_rate_catalog($1)value',[catalog]);
  const save=(catalog,payload,id=null)=>value('select public.save_exchange_rate($1,$2,$3)value',[catalog,payload,id]);
  async function daily(date='2026-10-31'){
   await assume();const result=(await list('exchange-rates')).find(row=>row.from_currency_id===1&&row.to_currency_id===2&&row.effective_date===date);
   assert.ok(result,'Synthetic rate with an authentic optimistic revision');return result;
  }
  const saveDaily=(row,spot)=>save('exchange-rates',{spot_rate:spot,_revision:row._revision},row.exchange_rate_id);
  async function snapshot(){
   await owner();const result={};
   for(const table of ['exchange_rates','consolidated_exchange_rates','fiscal_periods','currencies','subsidiaries','subsidiary_currencies'])result[table]=await value('select coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)value from public."'+table+'"t');
   result.contexts=await value("select coalesce(jsonb_agg(to_jsonb(t)order by id),'[]'::jsonb)value from rate_security_private.contexts t");return result;
  }
  async function catalog(){
   await owner();
   return rows(`select t.tgname,c.relname table_name,p.proname function_name,t.tgtype::int event_mask,t.tgenabled,
    array(select a.attname::text from pg_attribute a where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr)order by a.attname)update_columns
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid
    where not t.tgisinternal and n.nspname='public'and t.tgname in('auto_consolidated_rates_from_spot','auto_consolidated_rates_from_period')order by t.tgname`);
  }
  return{db,boundary,rows,value,owner,assume,list,save,daily,saveDaily,snapshot,catalog,helperSignatures,
   async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

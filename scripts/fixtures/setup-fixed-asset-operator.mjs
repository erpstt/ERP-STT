// Synthetic PGlite only. Fixed repository SQL boundaries, no historical data replay.
import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setupOpeningBalanceSecurity} from './setup-opening-balance-security.mjs';
import {setupAssetMasterSecurity} from './setup-asset-master-security.mjs';
async function source(name){
 const url=new URL('../../supabase/migrations/'+name,import.meta.url),path=fileURLToPath(url),item=await lstat(path);
 assert.ok(item.isFile()&&!item.isSymbolicLink());assert.equal(await realpath(path),path);
 return (await readFile(url,'utf8')).replaceAll('\r\n','\n');
}
function between(sql,start,end){const first=sql.indexOf(start),last=sql.indexOf(end,first+start.length);assert.ok(first>=0&&last>first,'Required fixed SQL boundary');return sql.slice(first,last);}
function required(sql,pattern){const value=sql.match(pattern);assert.ok(value,'Required current SQL statement');return value[0];}
export async function setupOpeningFixedAssetOperator(db){
 await setupOpeningBalanceSecurity(db);
 const auxiliary=await source('20261012150000_opening_fixed_asset_auxiliary.sql');
 // Add missing test-schema constraints/triggers from their actual definitions.
 // No historical public RPC or weaker historical RLS policy is installed.
 await db.exec(between(auxiliary,'alter table asset\n  add column if not exists opening_run_id','create or replace function validate_opening_asset_link()'));
 await db.exec(between(auxiliary,'create or replace function validate_opening_asset_link()','create or replace function validate_fixed_asset_local_currency()'));
 await db.exec(between(auxiliary,'-- El saldo acumulado inicial es historia del auxiliar;','create table if not exists opening_fixed_asset_lines('));
 for(const name of ['opening_fixed_asset_number_idx','opening_fixed_asset_run_idx'])await db.exec(required(auxiliary,new RegExp('create (?:unique )?index if not exists '+name+'[\\s\\S]*?;')));
 await db.exec(between(auxiliary,'create or replace function protect_opening_journal_mutation()','-- Opening journals represent balances already supported'));
 await db.exec('revoke all on function validate_opening_asset_link(),validate_opening_depreciation_link(),protect_opening_asset_depreciation(),protect_opening_journal_mutation() from public,anon,authenticated,service_role');
 const acl=required(auxiliary,/revoke all on function assign_asset_category_code\(\),[\s\S]*?;/);
 for(const match of acl.matchAll(/[a-z_]+\([^)]*\)/g)){
  const signature='public.'+match[0];
  if((await db.query('select to_regprocedure($1) p',[signature])).rows[0].p)await db.exec('revoke all on function '+signature+' from public,anon,authenticated');
 }
 // Current cost wrappers extend, rather than replace, the protected opening
 // engines. Install actual functions/schema only; the numbering/data block of
 // the precursor migration belongs to a separate financial feature's tests.
 const costs=await source('20261217001540_pending_cost_control.sql');
 await db.exec('set check_function_bodies=off');
 await db.exec(between(costs,"set local lock_timeout='5s';",'-- Separate numbering and classification'));
 await db.exec(await source('20261217005720_opening_pending_cost_auxiliary.sql'));
 await db.exec('set check_function_bodies=on');
}
export async function setupAssetCategoryReplication(db){
 await setupAssetMasterSecurity(db);
 await db.exec("update subsidiaries set name='Synthetic asset company '||subsidiary_id");
 const sql=await source('20261022140000_replicate_asset_categories_all_subsidiaries.sql');
 // Include the unchanged operator function and its REVOKE, omit auto-apply DO.
 await db.exec(between(sql,'create or replace function public.replicate_asset_categories_to_active_subsidiaries(','\ndo $$\ndeclare\n  source_id bigint;'));
}
export async function beginAssetCase(db,t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
export async function assumeAssetOperator(db,role=1,subsidiary=1,user=1){
 await db.exec('reset role');
 await db.query("insert into user_role_sessions values('p176-asset',$1,$2) on conflict(session_id)do update set user_id=$1,role_id=$2",[user,role]);
 await db.query("insert into user_company_sessions values('p176-asset',$1,$2) on conflict(session_id)do update set user_id=$1,subsidiary_id=$2",[user,subsidiary]);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-'+String(user).padStart(12,'0'),session_id:'p176-asset'})]);
 await db.exec('set role authenticated');
}
export async function deniedAssetSql(db,sql,params=[],code='42501'){
 await db.exec('savepoint expected_denial');
 try{await assert.rejects(db.query(sql,params),error=>error.code===code);}
 finally{await db.exec('rollback to savepoint expected_denial;release savepoint expected_denial');}
}
export const openingAssetPayload=()=>({expectedSubsidiaryId:1,openingDate:'2026-09-30',loadType:'MID_YEAR',transitionAccountId:501,rows:[{sourceType:'GL',sourceRow:1,account:'100100',currency:'USD',debit:'100',credit:'0',debitFx:'100',creditFx:'0'},{sourceType:'GL',sourceRow:2,account:'319999',currency:'USD',debit:'0',credit:'100',debitFx:'0',creditFx:'100'}],assets:[],pending:[],banks:[],costs:[]});

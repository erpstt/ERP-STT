import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setupOpeningFixedAssetsDbIsolated} from './setup-opening-fixed-assets-db-isolated.mjs';
const digest=(algorithm,text)=>createHash(algorithm).update(text).digest('hex');
export async function setupAutoAssetCategoryCodeIsolated(){
 const frozen=(await readFile(new URL('./setup-opening-fixed-assets-db-isolated.mjs',import.meta.url),'utf8')).replaceAll('\r\n','\n');
 assert.equal(digest('sha256',frozen),'2c47a15746f5805d8bc0dd8243ce1698496c7312f4fafe3d6c591cca2218658a','Opening composition remains frozen');
 const base=await setupOpeningFixedAssetsDbIsolated(),{db,rows,value,owner}=base;
 try{
  await owner();
  const original=(await readFile(new URL('../../supabase/migrations/20261012150000_opening_fixed_asset_auxiliary.sql',import.meta.url),'utf8')).replaceAll('\r\n','\n');
  const matches=[...original.matchAll(/create\s+or\s+replace\s+function\s+(?:public\.)?assign_asset_category_code\(\)[\s\S]*?as\s+\$\$([\s\S]*?)\$\$;/gi)];assert.equal(matches.length,1,'One current Oct12 generator definition');const match=matches[0];
  // Inspect the already-installed current generator; never replay DROP/NOTIFY.
  const generator=(await rows("select p.oid::int oid,md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))body,p.prosecdef,p.proconfig,p.proacl::text acl from pg_proc p where p.oid='public.assign_asset_category_code()'::regprocedure")).at(0);
  assert.equal(generator.body,digest('md5',match[1]));
  const triggerCatalogue=await rows("select t.oid::int oid,t.tgname,t.tgfoid::int function_oid,t.tgtype::int event_mask,t.tgenabled,pg_get_triggerdef(t.oid)definition from pg_trigger t where t.tgrelid='public.asset_category'::regclass and t.tgfoid='public.assign_asset_category_code()'::regprocedure and not t.tgisinternal order by t.oid");
  assert.equal(triggerCatalogue.length,1);assert.equal(triggerCatalogue[0].tgname,'category_code');assert.equal(triggerCatalogue[0].function_oid,generator.oid);assert.equal(triggerCatalogue[0].event_mask,23);assert.equal(triggerCatalogue[0].tgenabled,'O');assert.match(triggerCatalogue[0].definition,/BEFORE INSERT OR UPDATE OF category_code ON/);
  const acl=(await rows("select has_function_privilege('authenticated','public.save_asset_category(jsonb,bigint)','EXECUTE')public_authenticated,has_function_privilege('anon','public.save_asset_category(jsonb,bigint)','EXECUTE')public_anon,has_function_privilege('service_role','public.save_asset_category(jsonb,bigint)','EXECUTE')public_service,has_function_privilege('authenticated','asset_master_private.save_asset_category(jsonb,bigint)','EXECUTE')private_authenticated,has_function_privilege('anon','asset_master_private.save_asset_category(jsonb,bigint)','EXECUTE')private_anon,has_function_privilege('service_role','asset_master_private.save_asset_category(jsonb,bigint)','EXECUTE')private_service,has_table_privilege('authenticated','asset_category','INSERT')direct_insert,has_table_privilege('authenticated','asset_category','UPDATE')direct_update")).at(0);
  assert.equal(acl.public_authenticated,true);for(const [key,allowed]of Object.entries(acl))if(key!=='public_authenticated')assert.equal(allowed,false,key);
  const gate=(await rows("select md5(prosrc)body,position('legacy:all'in prosrc)=0 retired from pg_proc where oid='public.security_assert_role_access(text,text)'::regprocedure")).at(0);assert.equal(gate.retired,true);
  assert.equal(await value("select count(*)::int value from role_access_matrix where resource_key='legacy:all'"),0);
  assert.equal(await value("select exists(select 1 from pg_constraint where conrelid='public.role_access_matrix'::regclass and contype='c'and pg_get_constraintdef(oid)like'%legacy:all%')value"),true);
  const catalog=async()=>(await rows("select (select md5(coalesce(jsonb_agg(to_jsonb(p)order by p.oid),'[]'::jsonb)::text)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not like 'pg_%' and n.nspname<>'information_schema')functions,(select md5(coalesce(jsonb_agg(to_jsonb(t)order by t.oid),'[]'::jsonb)::text)from pg_trigger t where not t.tgisinternal)triggers")).at(0);
  const catalogBefore=await catalog();
  await db.exec('begin');let optionSeed;
  try{
   const financialBefore=await base.snapshot(),oldAccounts=await rows('select *from chart_accounts order by account_id'),oldGroups=await rows('select *from account_group order by group_id'),oldLinks=await rows('select *from account_subsidiaries order by account_id,subsidiary_id');
   assert.equal(await value("select count(*)::int value from account_group where group_id=910203 or group_name='SYNTHETIC Depreciación y Amortización AUTO'"),0);
   assert.equal(await value("select count(*)::int value from chart_accounts where account_id=910203 or account_number='519903'"),0);
   assert.equal(await value('select count(*)::int value from account_subsidiaries where account_id=910203'),0);
   // Supplier-invoice fixtures move historical account203 to another group.
   // Keep that row intact; seed only fresh, eligible local configuration.
   await db.exec("insert into account_group(group_id,category,parent_id,group_name)values(910203,'Gasto',null,'SYNTHETIC Depreciación y Amortización AUTO');insert into chart_accounts(account_id,account_number,account_name,category,account_group_id,accepts_entries,is_inactive,is_summary,account_type)values(910203,'519903','SYNTHETIC CATEGORY AUTO EXPENSE','Gasto',910203,true,false,false,'Gasto');insert into account_subsidiaries(account_id,subsidiary_id,is_active)values(910203,1,true)");
   const preservedAccounts=await rows('select *from chart_accounts where account_id<>910203 order by account_id'),preservedGroups=await rows('select *from account_group where group_id<>910203 order by group_id'),preservedLinks=await rows('select *from account_subsidiaries where account_id<>910203 order by account_id,subsidiary_id');
   assert.deepEqual(preservedAccounts,oldAccounts);assert.deepEqual(preservedGroups,oldGroups);assert.deepEqual(preservedLinks,oldLinks);
   const financialAfter=await base.snapshot();for(const table of base.tables)if(table!=='account_subsidiaries')assert.deepEqual(financialAfter[table],financialBefore[table],'Fresh account configuration cannot alter '+table);
   assert.ok(Number.isInteger(financialBefore.account_subsidiaries.count)&&Number.isInteger(financialAfter.account_subsidiaries.count));assert.equal(financialAfter.account_subsidiaries.count,financialBefore.account_subsidiaries.count+1);assert.deepEqual(await catalog(),catalogBefore);
   await base.assume();const preview=await value('select public.asset_category_options()value');assert.ok(preview.expenseAccounts.some(account=>Number(account.id)===910203),'Actual protected options expose the newly eligible expense account');await owner();
   const hashRows=data=>digest('sha256',JSON.stringify(data));
   optionSeed={groupId:910203,accountId:910203,accountNumber:'519903',subsidiaryId:1,onlyFreshRows:true,preexistingAccounts:{count:oldAccounts.length,before:hashRows(oldAccounts),after:hashRows(preservedAccounts)},preexistingGroups:{count:oldGroups.length,before:hashRows(oldGroups),after:hashRows(preservedGroups)},preexistingLinks:{count:oldLinks.length,before:hashRows(oldLinks),after:hashRows(preservedLinks)},catalogPreserved:true,scope:'Three new synthetic configuration rows only; existing account203 and all historical rows unchanged; options/generator/writers not replaced'};
   await db.exec('commit');
  }catch(error){await db.exec('rollback');throw error;}
  const baselineCategories=await rows('select *from asset_category order by category_id'),baselineCategoryIds=baselineCategories.map(row=>String(row.category_id));let serial=0;
  const options=()=>value('select public.asset_category_options()value');
  const report=()=>value("select public.asset_category_report('{}'::jsonb)value");
  const payload=async(patch={})=>{const data=await options();for(const key of['assetAccounts','depreciationAccounts','expenseAccounts'])assert.ok(Array.isArray(data[key])&&data[key].length,key);const a=data.assetAccounts[0].id,d=data.depreciationAccounts.find(row=>String(row.id)!==String(a))?.id,e=data.expenseAccounts.find(row=>![String(a),String(d)].includes(String(row.id)))?.id;assert.ok(a&&d&&e,'Three actual distinct accounting options');return{code:'AUTO',name:'SYNTHETIC CATEGORY AUTO '+(++serial),method:'Línea Recta',useful_life_months:12,residual:0,asset_account_id:a,depreciation_account_id:d,expense_account_id:e,active:true,...patch};};
  const save=(data,id=null)=>value('select public.save_asset_category($1::jsonb,$2::bigint)value',[data,id]);
  const stored=async id=>{await owner();return(await rows('select *from asset_category where category_id=$1',[id])).at(0);};
  return{...base,options,report,payload,save,stored,catalog,catalogBefore,baselineCategories,baselineCategoryIds,categoryComposition:{generator,optionSeed,generatorSource:{migration:'20261012150000_opening_fixed_asset_auxiliary.sql',bodyMd5:digest('md5',match[1])},triggerCatalogue,acl,gate,scope:'Already-installed generator, trigger and protected RPC only; no generator or private-engine replacement'}};
 }catch(error){await base.close();throw error;}
}

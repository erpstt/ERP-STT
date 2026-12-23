import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedFixedAssetOperatorRuntime}=await import('./fixtures/isolated-fixed-asset-operator-runtime.mjs');
const {beginAssetCase,deniedAssetSql}=await import('./fixtures/setup-fixed-asset-operator.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedFixedAssetOperatorRuntime();db=await runtime.createDatabase('replication');});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
async function tx(t){await beginAssetCase(db,t);await db.exec('insert into account_subsidiaries(account_id,subsidiary_id,is_active) values(201,2,true),(202,2,true),(203,2,true) on conflict do nothing');}
const call=async(apply=false,source=1)=>(await db.query('select replicate_asset_categories_to_active_subsidiaries($1,$2) value',[source,apply])).rows[0].value;
const rows=async()=>(await db.query('select category_id,category_code,category_name,description,subsidiary_id,useful_life_months,depreciation_method,residual_value_percentage,asset_account_id,depreciation_account_id,depreciation_expense_account_id,is_active from asset_category order by category_id')).rows;
test('replication operator ignores inherited credentials and retains an empty CWD',()=>{
 assert.equal(process.cwd(),runtime.directory);for(const name of ['SUPABASE_URL','SUPABASE_DB_PASSWORD','PGPASSWORD','DATABASE_URL','SMTP_PASSWORD','NODE_OPTIONS'])assert.equal(Object.hasOwn(process.env,name),false);
});
test('current replication function is owner-operated and not callable by anonymous, authenticated or service roles',async t=>{
 await tx(t);const metadata=(await db.query("select prosecdef,proconfig from pg_proc where oid='replicate_asset_categories_to_active_subsidiaries(bigint,boolean)'::regprocedure")).rows[0];
 assert.equal(metadata.prosecdef,true);assert.ok(metadata.proconfig.includes('search_path=public, pg_temp'));
 for(const role of ['anon','authenticated','service_role']){await db.exec('reset role;set role '+role);await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries(1,false)');await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries(1,true)');}
});
test('preview plans missing categories without writing or including inactive subsidiaries',async t=>{
 await tx(t);const before=await rows(),result=await call();const count=before.filter(r=>r.subsidiary_id===1).length;
 assert.equal(result.sourceCategories,count);assert.equal(result.targetSubsidiaries,1);assert.equal(result.planned,count);assert.equal(result.created,0);assert.equal(result.applied,false);assert.equal(result.conflictCount,0);assert.equal(result.accountIssueCount,0);assert.deepEqual(await rows(),before);
});
test('apply copies all canonical fields and preserves source plus unrelated destination definitions',async t=>{
 await tx(t);const before=await rows(),sourceRows=before.filter(r=>r.subsidiary_id===1),unrelated=before.find(r=>r.subsidiary_id===2);
 const result=await call(true);assert.equal(result.created,sourceRows.length);assert.equal(result.applied,true);
 const after=await rows();for(const original of sourceRows){const copy=after.find(r=>r.subsidiary_id===2&&r.category_code===original.category_code);assert.ok(copy);const{category_id,subsidiary_id,...definition}=copy;const{category_id:sourceId,subsidiary_id:sourceSid,...canonical}=original;assert.deepEqual(definition,canonical);}
 assert.deepEqual(after.find(r=>r.category_id===unrelated.category_id),unrelated);assert.deepEqual(after.filter(r=>r.subsidiary_id===1),sourceRows);
 assert.equal(after.some(r=>[3,4].includes(r.subsidiary_id)),false);
});
test('repeated apply is idempotent and repairing a missing copy creates exactly one row',async t=>{
 await tx(t);await call(true);const before=await rows(),again=await call(true);assert.equal(again.planned,0);assert.equal(again.created,0);assert.equal(again.unchanged,again.sourceCategories);assert.deepEqual(await rows(),before);
 const copy=before.find(r=>r.subsidiary_id===2&&r.category_code===before.find(r=>r.subsidiary_id===1).category_code);
 await db.query('delete from asset_category where category_id=$1',[copy.category_id]);const repaired=await call(true);assert.equal(repaired.created,1);assert.equal(repaired.conflictCount,0);assert.equal((await rows()).length,before.length);
});
test('case and surrounding whitespace identify an unchanged logical category',async t=>{
 await tx(t);await call(true);const copied=(await rows()).find(r=>r.subsidiary_id===2&&r.category_code==='CAT1');
 await db.query("update asset_category set category_name='  '||upper(category_name)||'  ' where category_id=$1",[copied.category_id]);
 const before=await rows(),result=await call(true);assert.equal(result.created,0);assert.equal(result.conflictCount,0);assert.equal(result.unchanged,result.sourceCategories);assert.deepEqual(await rows(),before);
});
test('local content conflicts are previewed and apply cannot overwrite or partially insert',async t=>{
 await tx(t);await call(true);const copied=(await rows()).find(r=>r.subsidiary_id===2&&r.category_code==='CAT1');
 await db.query("update asset_category set description='Synthetic local configuration' where category_id=$1",[copied.category_id]);
 await db.query("delete from asset_category where subsidiary_id=2 and category_code='CAT2'");const before=await rows(),preview=await call();
 assert.equal(preview.conflictCount,1);assert.equal(preview.planned,1);assert.deepEqual(preview.conflicts[0].differentFields,['descripcion']);
 await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries(1,true)',[],'P0001');assert.deepEqual(await rows(),before);
});
test('same name with a different code is reported as a conflict rather than duplicated',async t=>{
 await tx(t);await call(true);const copy=(await rows()).find(r=>r.subsidiary_id===2&&r.category_code==='CAT1');
 await db.query('delete from asset_category where category_id=$1',[copy.category_id]);
 await db.exec("insert into asset_category(category_code,category_name,description,subsidiary_id,useful_life_months,depreciation_method,residual_value_percentage,asset_account_id,depreciation_account_id,depreciation_expense_account_id,is_active) select 'LOCAL-SYNTHETIC',category_name,description,2,useful_life_months,depreciation_method,residual_value_percentage,asset_account_id,depreciation_account_id,depreciation_expense_account_id,is_active from asset_category where subsidiary_id=1 and category_code='CAT1'");
 const before=await rows(),result=await call();
 assert.equal(result.conflictCount,1);assert.deepEqual(result.conflicts[0].differentFields,['codigo']);await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries(1,true)',[],'P0001');assert.deepEqual(await rows(),before);
});
test('inactive accounts, non-posting accounts and missing or disabled company scopes block every write',async t=>{
 await tx(t);
 const variants=[["update chart_accounts set is_inactive=true where account_id=201",'CUENTA_INACTIVA'],["update chart_accounts set accepts_entries=false where account_id=201",'CUENTA_NO_RECIBE_MOVIMIENTOS'],["delete from account_subsidiaries where account_id=201 and subsidiary_id=2",'CUENTA_NO_ASIGNADA_A_SUBSIDIARIA'],["update account_subsidiaries set is_active=false where account_id=201 and subsidiary_id=2",'CUENTA_INACTIVA_EN_SUBSIDIARIA']];
 for(const[change,reason]of variants){
  await db.exec('savepoint account_variant');await db.exec(change);const before=await rows(),preview=await call();assert.ok(preview.accountIssueCount>=1);assert.ok(preview.accountIssues.some(i=>i.subsidiaryId===2&&i.categoryCode==='CAT1'&&i.accountRole==='ACTIVO'&&i.reason===reason));
  await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries(1,true)',[],'P0001');assert.deepEqual(await rows(),before);await db.exec('rollback to savepoint account_variant;release savepoint account_variant');
 }
});
test('missing, inactive and empty source catalogues fail without modifying destination data',async t=>{
 await tx(t);const before=await rows();for(const source of [0,3])await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries($1,true)',[source],'P0001');
 await db.exec("insert into subsidiaries(subsidiary_id,name,is_active,currency_id) values(71,'Synthetic empty catalogue',true,1)");await deniedAssetSql(db,'select replicate_asset_categories_to_active_subsidiaries(71,true)',[],'P0001');assert.deepEqual(await rows(),before);
});

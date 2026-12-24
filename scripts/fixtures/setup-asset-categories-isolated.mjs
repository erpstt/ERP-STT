

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setupAutoAssetCategoryCodeIsolated} from './setup-auto-asset-category-code-isolated.mjs';
const newIds=[18001,18002,18003],newCodes=['915001','915902','951003'];
// This fixture adds only synthetic account configuration. Every category and
// used asset is later created through the actual protected public writers.
export async function setupAssetCategoriesIsolated(){
 const frozen=await readFile(new URL('./setup-auto-asset-category-code-isolated.mjs',import.meta.url)),decoded=frozen.toString('utf8');assert.ok(Buffer.from(decoded,'utf8').equals(frozen));const autoFixtureCanonicalSha256=createHash('sha256').update(decoded.replaceAll('\r\n','\n')).digest('hex');assert.equal(autoFixtureCanonicalSha256,'af51640f66c345c59b64f8603052ac0f26ad12fef066bf03c102f93a12396821','Frozen actual AUTO composition');
 const base=await setupAutoAssetCategoryCodeIsolated(),{db,value,rows,owner}=base;
 try{
  await owner();await db.exec('begin');await base.assume();const optionData=await base.options();
  const selected=[optionData.assetAccounts[0]?.id,optionData.depreciationAccounts[0]?.id,optionData.expenseAccounts[0]?.id];assert.equal(new Set(selected.map(String)).size,3);assert.ok(selected.every(Boolean));await owner();
  const existingAccounts=await rows('select *from chart_accounts order by account_id');
  const existingLinks=await rows('select *from account_subsidiaries order by account_id,subsidiary_id');
  const catalogBefore=await base.catalog();


  // Complete only the two current production uniqueness indexes absent from
  // the synthetic inherited table. Do not replay other historical statements.
  const indexBytes=await readFile(new URL('../../supabase/migrations/20260903180000_asset_categories_management.sql',import.meta.url)),indexDecoded=indexBytes.toString('utf8');assert.ok(Buffer.from(indexDecoded,'utf8').equals(indexBytes));const indexSource=indexDecoded.replaceAll('\r\n','\n');
  const expectedIndexNames=['asset_category_subsidiary_code_idx','asset_category_subsidiary_name_idx'];
  const indexStatements=[...indexSource.matchAll(/create unique index if not exists (asset_category_subsidiary_(?:name|code)_idx) on asset_category[^;]+;/g)];assert.equal(indexStatements.length,2);assert.deepEqual(indexStatements.map(m=>m[1]).sort(),expectedIndexNames);
  const categoryIndexes=()=>rows("select c.oid::int oid,c.relname name,i.indisunique,i.indisvalid,i.indisready,i.indnkeyatts::int key_count,i.indnatts::int attribute_count,am.amname access_method,case when i.indnatts>=2 then array[pg_get_indexdef(i.indexrelid,1,true),pg_get_indexdef(i.indexrelid,2,true)]else array[pg_get_indexdef(i.indexrelid,1,true)]end index_columns,pg_get_expr(i.indexprs,i.indrelid)expressions,pg_get_expr(i.indpred,i.indrelid)predicate,pg_get_indexdef(i.indexrelid)definition from pg_index i join pg_class c on c.oid=i.indexrelid join pg_am am on am.oid=c.relam where i.indrelid='public.asset_category'::regclass order by c.relname");
  const indexesBefore=await categoryIndexes();assert.equal(indexesBefore.some(row=>expectedIndexNames.includes(row.name)),false);assert.equal(indexesBefore.some(row=>row.indisunique&&/category_name|category_code/.test(row.definition)),false,'No equivalent category name or code uniqueness index was already installed');
  const categoryRowsBefore=await rows('select *from asset_category order by category_id');
  const categoryColumns=()=>rows("select to_jsonb(a)metadata from pg_attribute a where a.attrelid='public.asset_category'::regclass and a.attnum>0 order by a.attnum");const categoryColumnsBefore=await categoryColumns();
  for(const field of['category_name','category_code']){const fold=field==='category_name'?'lower':'upper';assert.equal(await value('select count(*)::int value from(select subsidiary_id,'+fold+'('+field+') folded from asset_category where subsidiary_id is not null and '+field+' is not null group by subsidiary_id,'+fold+'('+field+') having count(*)>1)duplicates'),0,'Existing synthetic rows do not need deduplication');}
  for(const statement of indexStatements)await db.exec(statement[0]);

  const completedIndexes=await categoryIndexes(),addedIndexes=completedIndexes.filter(row=>expectedIndexNames.includes(row.name));assert.equal(completedIndexes.length,indexesBefore.length+2);assert.equal(addedIndexes.length,2);assert.deepEqual(completedIndexes.filter(row=>!expectedIndexNames.includes(row.name)),indexesBefore);
  for(const index of addedIndexes){assert.equal(index.indisunique,true);assert.equal(index.indisvalid,true);assert.equal(index.indisready,true);assert.equal(index.key_count,2);assert.equal(index.attribute_count,2);assert.equal(index.access_method,'btree');const code=index.name.endsWith('_code_idx'),expectedExpression=code?'upper(category_code)':'lower(category_name)';assert.deepEqual(index.index_columns,['subsidiary_id',expectedExpression]);assert.equal(index.expressions,expectedExpression);const predicate=(index.predicate??'').replace(/[()\s]/g,'').toLowerCase();assert.equal(predicate,code?'subsidiary_idisnotnullandcategory_codeisnotnull':'subsidiary_idisnotnull');}
  assert.deepEqual(await rows('select *from asset_category order by category_id'),categoryRowsBefore);assert.deepEqual(await categoryColumns(),categoryColumnsBefore);assert.deepEqual(await base.catalog(),catalogBefore);
  const categoryIndexComposition={indexesBefore,addedIndexes,indexSourceCanonicalSha256:createHash('sha256').update(indexSource).digest('hex'),statementsCanonicalSha256:createHash('sha256').update(indexStatements.map(m=>m[0]).join('\n')).digest('hex'),scope:'Only two exact current versioned uniqueness indexes; no row deduplication or other historical SQL'};

  assert.equal(await value('select count(*)::int value from chart_accounts where account_id=any($1::bigint[])or account_number=any($2::text[])',[newIds,newCodes]),0);
  assert.equal(await value('select count(*)::int value from account_subsidiaries where account_id=any($1::bigint[])',[newIds]),0);
  const copied=[];
  for(let index=0;index<selected.length;index++){
   const original=existingAccounts.find(row=>String(row.account_id)===String(selected[index]));assert.ok(original?.account_group_id);
   const inserted=await rows('insert into chart_accounts(account_id,account_number,account_name,category,account_group_id,account_type,accepts_entries,is_inactive)values($1,$2,$3,$4,$5,$6,true,false)returning *',[newIds[index],newCodes[index],'Synthetic category alternative '+index,original.category,original.account_group_id,original.account_type]);assert.equal(inserted.length,1);assert.equal(String(inserted[0].account_group_id),String(original.account_group_id));
   await db.query('insert into account_subsidiaries(account_id,subsidiary_id,is_active)values($1,1,true)',[newIds[index]]);copied.push({id:newIds[index],number:newCodes[index],sourceId:original.account_id,groupId:original.account_group_id});
  }
  const preserved=async()=>{await owner();assert.deepEqual(await rows('select *from chart_accounts where account_id<>all($1::bigint[])order by account_id',[newIds]),existingAccounts);assert.deepEqual(await rows('select *from account_subsidiaries where account_id<>all($1::bigint[])order by account_id,subsidiary_id',[newIds]),existingLinks);assert.deepEqual(await base.catalog(),catalogBefore);assert.deepEqual(await categoryIndexes(),completedIndexes);};
  await preserved();for(const[id,pattern]of[[newIds[0],'propiedad.*planta.*equipo'],[newIds[1],'depreciaci.n acumulada'],[newIds[2],'depreciaci.n y amortizaci.n']])assert.equal(await value('select public.account_belongs_to_group($1,$2)value',[id,pattern]),true);
  await db.exec('commit');

  let serial=0;
  const manualPayload=async(patch={})=>base.payload({code:'SYN-MANUAL-'+(++serial),name:'Synthetic manual category '+serial,description:'Synthetic manual lifecycle',useful_life_months:60,residual:5,...patch});
  const fromStored=row=>({code:row.category_code,name:row.category_name,description:row.description,method:row.depreciation_method,useful_life_months:row.useful_life_months,residual:row.residual_value_percentage,asset_account_id:row.asset_account_id,depreciation_account_id:row.depreciation_account_id,expense_account_id:row.depreciation_expense_account_id,active:row.is_active});
  const categoryReport=filters=>value('select public.asset_category_report($1::jsonb)value',[filters??{}]);
  const remove=id=>value('select public.delete_asset_category($1::bigint)value',[id]);
  const catalogSave=(payload,id)=>value('select public.save_asset_category_catalog($1::jsonb,$2::bigint)value',[payload,id]);
  const createAsset=async categoryId=>{
   await base.assume();const payload={name:'Synthetic used category asset '+(++serial),description:'Created through actual protected master',serial:'SYNTHETIC-CATEGORY-ASSET-'+serial,category_id:categoryId,location_id:1,currency_id:1,purchase_date:'2026-10-01',service_date:'2026-10-01',cost:'1200',rate:1,status:'ACTIVO'};
   const saved=await value('select public.save_fixed_asset($1::jsonb,null)value',[payload]);assert.ok(saved?.id);await owner();const asset=(await rows('select *from asset where asset_id=$1',[saved.id]))[0];assert.ok(asset);assert.equal(String(asset.category_id),String(categoryId));assert.equal(asset.is_opening_balance,false);return asset;
  };
  const extraTables=['chart_accounts','account_group','role_access_matrix','accounting_books'];
  const categorySnapshot=async()=>{const state=await base.snapshot();for(const table of extraTables)state[table]=(await rows('select count(*)::int count,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from public.'+table+' t'))[0];return state;};
  return{...base,manualPayload,fromStored,categoryReport,remove,catalogSave,createAsset,categorySnapshot,preserved,alternativeAccounts:copied,categoryCrudComposition:{autoFixtureCanonicalSha256,categoryIndexComposition,catalogBefore,existingAccountCount:existingAccounts.length,existingLinkCount:existingLinks.length,configurationSeedScope:'Three new synthetic account configuration rows and company1 links only; existing full rows, functions, triggers and ACL preserved; no account-creation API acceptance'},async close(){try{await preserved();}finally{await base.close();}}};
 }catch(error){try{await db.exec('rollback;reset role');}finally{await base.close();}throw error;}
}

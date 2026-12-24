

import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated asset category tests accept no arguments.\n');process.exit(2);}
const {setupAssetCategoriesIsolated}=await import('./fixtures/setup-asset-categories-isolated.mjs');
// Manual CRUD only. AUTO generation remains covered by its separate frozen suite.
let f;before(async()=>{f=await setupAssetCategoriesIsolated();});after(async()=>{if(f)await f.close();});
const eq=async(a,b)=>assert.equal(await f.value('select $1::numeric=$2::numeric value',[a,b]),true,String(a)+' != '+b);
async function transaction(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');await f.preserved();assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);f.runtime.assertClean();});await f.assume();}
async function rejected(run,codes='42501',message,phase){await f.db.exec('savepoint denied_category');try{await assert.rejects(run,error=>{assert.ok([codes].flat().includes(error.code),String(error.code)+': '+error.message);if(message)assert.match(error.message,message);if(phase)assert.match(error.where??'',phase);return true;});}finally{await f.db.exec('rollback to savepoint denied_category;release savepoint denied_category');}}
async function atomic(run,codes='42501',message,phase){const before=await f.categorySnapshot();await f.db.exec('set role authenticated');await rejected(run,codes,message,phase);assert.deepEqual(await f.categorySnapshot(),before);}
async function category(patch={}){await f.assume();const payload=await f.manualPayload(patch),saved=await f.save(payload);assert.ok(saved?.id);const stored=await f.stored(saved.id);assert.ok(stored);assert.equal(stored.subsidiary_id,1);return{id:Number(saved.id),payload,stored};}
async function listed(id,filters={}){await f.assume();return(await f.categoryReport(filters)).rows.find(row=>Number(row.id)===Number(id));}

test('actual grouped options native A06 wrappers and three isolated configuration accounts preserve every inherited catalog',async t=>{
 await transaction(t);assert.equal(f.categoryCrudComposition.categoryIndexComposition.addedIndexes.length,2);await f.preserved();await f.assume();const options=await f.options();assert.equal(Number(options.subsidiary.id),1);for(const[index,key]of['assetAccounts','depreciationAccounts','expenseAccounts'].entries()){assert.ok(Array.isArray(options[key])&&options[key].length>0);assert.ok(options[key].some(row=>Number(row.id)===f.alternativeAccounts[index].id));}assert.equal(f.alternativeAccounts.length,3);assert.equal(f.categoryComposition.gate.retired,true);assert.deepEqual(await f.catalog(),f.categoryCrudComposition.catalogBefore);
});

test('the original manual create report delete and rollback contract uses actual protected writers and reversible configuration',async t=>{
 await transaction(t);const created=await category({code:'TEST-ACT',name:'Synthetic reversible category',useful_life_months:60,residual:5});assert.equal(created.stored.category_code,'TEST-ACT');await eq(created.stored.useful_life_months,60);await eq(created.stored.residual_value_percentage,5);await f.assume();const report=await f.categoryReport({search:'TEST-ACT',status:'ALL'});assert.equal(report.rows.length,1);assert.equal(Number(report.rows[0].id),created.id);await f.assume();assert.equal(await f.remove(created.id),true);assert.equal(await f.stored(created.id),undefined);
});

test('manual code and name normalization retain description search and selected-company storage',async t=>{
 await transaction(t);const created=await category({code:'  syn-case  ',name:'  Synthetic trimmed name  ',description:'UNIQUE-MANUAL-DESCRIPTION'});assert.equal(created.stored.category_code,'SYN-CASE');assert.equal(created.stored.category_name,'Synthetic trimmed name');const row=await listed(created.id,{search:'unique-manual-description'});assert.ok(row);assert.equal(row.code,'SYN-CASE');
});

test('an unused own category can change its definition through the actual edit contract',async t=>{
 await transaction(t);const created=await category();const updated={...created.payload,code:'SYN-EDIT',name:'Synthetic edited category',method:'Suma de los Dígitos de los Años',useful_life_months:24,residual:10,asset_account_id:f.alternativeAccounts[0].id,depreciation_account_id:f.alternativeAccounts[1].id,expense_account_id:f.alternativeAccounts[2].id};await f.assume();await f.save(updated,created.id);const row=await f.stored(created.id);assert.equal(row.category_code,created.stored.category_code);assert.equal(row.depreciation_method,updated.method);await eq(row.useful_life_months,24);await eq(row.residual_value_percentage,10);assert.equal(Number(row.asset_account_id),f.alternativeAccounts[0].id);assert.equal((await listed(created.id,{search:'Synthetic edited category'})).name,updated.name);
});

test('the real non-depreciable branch stores its canonical life and reports an optional expense account',async t=>{
 await transaction(t);const created=await category({method:'No Depreciable',useful_life_months:60,residual:0,expense_account_id:null});await eq(created.stored.useful_life_months,1);assert.equal(created.stored.depreciation_expense_account_id,null);const row=await listed(created.id);assert.equal(row.method,'No Depreciable');assert.equal(row.expenseAccount,'No aplica');await f.assume();assert.equal(await f.remove(created.id),true);
});

test('invalid scalar and descriptive inputs fail before changing any chosen relation',async t=>{
 await transaction(t);for(const patch of[{code:''},{name:'  '},{method:null},{method:'OTHER'},{residual:-1},{residual:101},{residual:'NaN'},{residual:'Infinity'},{useful_life_months:0},{useful_life_months:-1},{useful_life_months:'not-an-integer'},{useful_life_months:2147483648}]){await f.assume();const payload=await f.manualPayload(patch);await atomic(()=>f.save(payload),['22023','22P02','22003']);}
});

test('missing duplicate unavailable and wrong-group accounts are rejected by current validation without partial rows',async t=>{
 await transaction(t);const payload=await f.manualPayload();for(const patch of[{asset_account_id:null},{depreciation_account_id:null},{expense_account_id:null},{depreciation_account_id:payload.asset_account_id},{asset_account_id:payload.depreciation_account_id,depreciation_account_id:payload.asset_account_id},{asset_account_id:999999}]){await f.assume();await atomic(()=>f.save({...payload,...patch}),['22023','42501']);}
});

test('duplicate explicit manual codes leave the original own category and every chosen relation unchanged',async t=>{
 await transaction(t);const created=await category({code:'SYN-DUPLICATE'});await f.assume();const duplicate=await f.manualPayload({code:created.stored.category_code,name:'Synthetic duplicate attempt'});await atomic(()=>f.save(duplicate),'23505');assert.deepEqual(await f.stored(created.id),created.stored);
});

test('a category linked to an own asset created by the real master refuses deletion and all six accounting-definition changes',async t=>{
 await transaction(t);const created=await category();const asset=await f.createAsset(created.id);assert.equal(Number(asset.category_id),created.id);await f.assume();await atomic(()=>f.remove(created.id),'55000',/vinculada|activos|aperturas/);
 for(const patch of[{asset_account_id:f.alternativeAccounts[0].id},{depreciation_account_id:f.alternativeAccounts[1].id},{expense_account_id:f.alternativeAccounts[2].id},{method:'Suma de los Dígitos de los Años'},{useful_life_months:61},{residual:6}]){await f.assume();await atomic(()=>f.save({...created.payload,...patch},created.id),'55000',/categor[ií]a.*activos|definici[oó]n.*contable/i,/asset_master_private\.save_validated_category/);}
 assert.deepEqual(await f.stored(created.id),created.stored);
});

test('descriptive edits and inactivation of an own used category preserve its asset and match active and inactive report filters',async t=>{
 await transaction(t);const created=await category(),asset=await f.createAsset(created.id);await f.assume();await f.save({...created.payload,name:'Synthetic descriptive edit',description:'Used own category description',active:false},created.id);const row=await f.stored(created.id);assert.equal(row.category_name,'Synthetic descriptive edit');assert.equal(row.is_active,false);await eq(row.useful_life_months,60);assert.equal(await listed(created.id,{status:'ACTIVE'}),undefined);assert.ok(await listed(created.id,{status:'INACTIVE',search:'own category description'}));await f.owner();assert.deepEqual((await f.rows('select *from asset where asset_id=$1',[asset.asset_id]))[0],asset);
});

test('the generic protected catalog edits an own unused category and rejects protected metadata or foreign subsidiary fields',async t=>{
 await transaction(t);const created=await category();await f.assume();const saved=await f.catalogSave({category_name:'Synthetic generic edit',useful_life_months:48,asset_account_id:f.alternativeAccounts[0].id},created.id);assert.equal(Number(saved.category_id),created.id);const stored=await f.stored(created.id);assert.equal(stored.category_name,'Synthetic generic edit');assert.equal(stored.category_code,created.stored.category_code);await eq(stored.useful_life_months,48);await f.assume();await atomic(()=>f.catalogSave({is_opening_balance:true},created.id));await f.assume();await atomic(()=>f.catalogSave({subsidiary_id:2},created.id));
});

test('selected company scope prevents reading or changing an own category from a different company and controls direct-writer scope hints',async t=>{
 await transaction(t);const created=await category();await f.assume(1,1,2);assert.deepEqual((await f.categoryReport({search:created.stored.category_code,subsidiaryId:1})).rows,[]);await atomic(()=>f.save(created.payload,created.id));await f.assume(1,1,2);await atomic(()=>f.remove(created.id));await f.assume(1,1,2);await atomic(()=>f.catalogSave({category_name:'Synthetic forbidden foreign edit'},created.id));await f.assume();assert.deepEqual(await f.stored(created.id),created.stored);await f.assume();const spoof=await f.manualPayload({subsidiary_id:2});await atomic(()=>f.save(spoof));
});

test('a real read-only role may view options and reports while all create edit delete and generic mutations stay denied',async t=>{
 await transaction(t);const created=await category();await f.assume(1,3);assert.ok((await f.options()).assetAccounts.length);const result=await f.categoryReport({search:created.stored.category_code});assert.equal(result.rows.length,1);assert.equal(result.permissions.canCreate,false);await atomic(()=>f.save(created.payload));await f.assume(1,3);await atomic(()=>f.save({...created.payload,name:'Synthetic denied'},created.id));await f.assume(1,3);await atomic(()=>f.remove(created.id));await f.assume(1,3);await atomic(()=>f.catalogSave({category_name:'Synthetic denied'},created.id));
});

test('create edit and delete permissions operate independently from view through the actual public contracts',async t=>{
 await transaction(t);const payload=await f.manualPayload();await f.owner();await f.db.exec("update role_access_matrix set can_view=false,can_create=true,can_edit=false,can_delete=false where role_id=2 and resource_key='fixed-assets:asset-categories'");await f.assume(1,2);await rejected(()=>f.options());await rejected(()=>f.categoryReport());const saved=await f.save(payload);assert.ok(saved.id);const id=Number(saved.id);await f.owner();await f.db.exec("update role_access_matrix set can_create=false,can_edit=true where role_id=2 and resource_key='fixed-assets:asset-categories'");await f.assume(1,2);await f.save({...payload,name:'Synthetic edit without view'},id);assert.equal((await f.stored(id)).category_name,'Synthetic edit without view');await f.owner();await f.db.exec("update role_access_matrix set can_edit=false,can_delete=true where role_id=2 and resource_key='fixed-assets:asset-categories'");await f.assume(1,2);assert.equal(await f.remove(id),true);assert.equal(await f.stored(id),undefined);
});

test('the active role cannot borrow view or create grants from other assigned roles',async t=>{
 await transaction(t);const payload=await f.manualPayload();await f.owner();await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='fixed-assets:asset-categories'");await f.assume();await atomic(()=>f.options());await f.assume();await atomic(()=>f.save(payload));await f.assume(1,3);assert.ok((await f.options()).assetAccounts.length);await atomic(()=>f.save(payload));
});

test('native device claims session role company membership and user activity constrain both category reads and writes',async t=>{
 await transaction(t);const payload=await f.manualPayload();const attempts=[()=>f.assume(1,1,1,2),async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");},async()=>{await f.assume();await f.db.exec('reset role;update sessions set revoked_at=now()where user_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_roles where user_id=1 and role_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');},async()=>{await f.assume();await f.db.exec('reset role;update users set is_active=false where user_id=1');}];
 for(const prepare of attempts){await f.owner();await f.db.exec('savepoint category_actor');await prepare();await atomic(()=>f.options());await f.db.exec('set role authenticated');await atomic(()=>f.save(payload));await f.db.exec('rollback to category_actor;release category_actor');}
});

test('anonymous service private delegates and raw table mutation retain their actual ACL closure',async t=>{
 await transaction(t);const created=await category();for(const role of['anon','service_role']){await f.owner();await f.db.query("select set_config('request.jwt.claims','{}',false)");await f.db.exec('set role '+role);await rejected(()=>f.options());await rejected(()=>f.categoryReport());await rejected(()=>f.save(created.payload));await rejected(()=>f.remove(created.id));}
 await f.assume();for(const sql of["select asset_master_private.save_asset_category('{}',null)","select asset_master_private.save_validated_category('{}',null)","insert into asset_category(category_name)select'Synthetic denied'where false","update asset_category set category_name='Synthetic denied'where false",'delete from asset_category where false'])await rejected(()=>f.db.query(sql));
});

test('rolling back own real category and asset creation restores every chosen relation and all inherited catalogs',async t=>{
 await f.owner();const baseline=await f.categorySnapshot();let open=false;t.after(async()=>{if(open)await f.db.exec('rollback;reset role');await f.preserved();f.runtime.assertClean();});await f.db.exec('begin');open=true;
 const created=await category();await f.createAsset(created.id);await f.assume();await f.save({...created.payload,name:'Synthetic final descriptive edit'},created.id);assert.notDeepEqual(await f.categorySnapshot(),baseline);await f.assume();await atomic(()=>f.remove(created.id),'55000');await f.assume();const report=await f.categoryReport({search:created.stored.category_code});assert.equal(report.rows.length,1);await eq(report.rows[0].assets,1);
 await f.db.exec('rollback;reset role');open=false;assert.deepEqual(await f.categorySnapshot(),baseline);await f.preserved();assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

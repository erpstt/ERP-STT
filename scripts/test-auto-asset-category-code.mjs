import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated automatic asset category code tests accept no arguments.\n');process.exit(2);}
const {setupAutoAssetCategoryCodeIsolated}=await import('./fixtures/setup-auto-asset-category-code-isolated.mjs');
let f;
before(async()=>{f=await setupAutoAssetCategoryCodeIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);f.runtime.assertClean();});await f.assume();}
async function denied(t,label,run,code='42501'){await f.db.exec('savepoint denied_category');let record;try{await assert.rejects(run,error=>{assert.equal(error.code,code,String(error.code)+': '+error.message);record={label,code:error.code,message:error.message};return true;});}finally{await f.db.exec('rollback to savepoint denied_category;release savepoint denied_category');}assert.ok(record);t.diagnostic('CATEGORY_CODE_REJECTION '+JSON.stringify(record));}
async function otherRelations(before){const after=await f.snapshot();for(const table of f.tables)if(table!=='asset_category')assert.deepEqual(after[table],before[table],'Category master operation cannot change '+table);assert.deepEqual(await f.rows('select *from asset_category where category_id=any($1::bigint[])order by category_id',[f.baselineCategoryIds]),f.baselineCategories,'Pre-existing categories remain unchanged');}
async function create(patch={}){await f.assume();const payload=await f.payload(patch),saved=await f.save(payload);assert.ok(saved.id);assert.ok(!f.baselineCategoryIds.includes(String(saved.id)));const row=await f.stored(saved.id);assert.match(row.category_code,/^CAT-ACT-\d{6}$/);assert.equal(Number(row.subsidiary_id),1);assert.equal(row.category_name,payload.name);return{payload,saved,row};}

test('the original AUTO contract uses real accounting options generator trigger A06 and protected save',async t=>{
 await tx(t);const before=await f.snapshot();await f.assume();const payload=await f.payload();assert.deepEqual(await f.snapshot(),before,'Options do not reserve a category code');await f.assume();const saved=await f.save(payload),row=await f.stored(saved.id);assert.match(row.category_code,/^CAT-ACT-\d{6}$/);assert.equal(Number(row.subsidiary_id),1);assert.equal(row.category_name,payload.name);const after=await f.snapshot();assert.ok(Number.isInteger(before.asset_category.count)&&Number.isInteger(after.asset_category.count));assert.equal(after.asset_category.count,before.asset_category.count+1);await otherRelations(before);assert.deepEqual(await f.catalog(),f.catalogBefore);t.diagnostic('CATEGORY_CODE_ENGINE_EVIDENCE '+JSON.stringify({automatic:true,code:row.category_code,composition:f.categoryComposition,limits:'Synthetic new categories only; selected25 relations; no monetary posting physical concurrency hosted Auth or native identity-sequence rollback acceptance'}));
});
test('two real AUTO creations are distinct and editing a new category cannot replace its assigned code',async t=>{
 await tx(t);const before=await f.snapshot(),first=await create(),second=await create();assert.notEqual(first.row.category_code,second.row.category_code);await f.assume();await f.save({...first.payload,name:'SYNTHETIC CATEGORY AUTO EDITED',code:'ATTEMPTED-REPLACEMENT'},first.saved.id);const edited=await f.stored(first.saved.id);assert.equal(edited.category_code,first.row.category_code);assert.equal(edited.category_name,'SYNTHETIC CATEGORY AUTO EDITED');assert.equal((await f.stored(second.saved.id)).category_code,second.row.category_code);await otherRelations(before);
});
test('actual options and category report remain read-only before and after a new AUTO category',async t=>{
 await tx(t);await create();const before=await f.snapshot();await f.assume();const options=await f.options(),report=await f.report();assert.ok(Array.isArray(options.assetAccounts));assert.equal(report.permissions.canCreate,true);assert.equal(report.permissions.canEdit,true);assert.deepEqual(await f.snapshot(),before);
});
test('a native view-only role and an incorrect device cannot create an AUTO category',async t=>{
 await tx(t);await f.assume();const payload=await f.payload(),before=await f.snapshot();await f.assume(1,3,1);assert.ok((await f.options()).assetAccounts);await denied(t,'view-only role',()=>f.save(payload));await f.assume(1,1,1,2);await denied(t,'wrong device',()=>f.save(payload));assert.deepEqual(await f.snapshot(),before);
});
test('company payload mismatch and editing another company category reject only the new trial category',async t=>{
 await tx(t);const created=await create(),before=await f.snapshot();await f.assume();await denied(t,'foreign payload subsidiary',()=>f.save({...created.payload,subsidiary_id:2}));await f.assume(1,1,2,1);await denied(t,'foreign new category edit',()=>f.save({...created.payload,name:'SYNTHETIC CATEGORY AUTO FOREIGN EDIT'},created.saved.id));assert.deepEqual(await f.snapshot(),before);
});
test('revoking create preserves real read-only options and report while the protected writer refuses',async t=>{
 await tx(t);await f.assume();const payload=await f.payload();await f.owner();const changed=await f.rows("update role_access_matrix set can_create=false where role_id=1 and resource_key='fixed-assets:asset-categories'returning role_id");assert.equal(changed.length,1);const before=await f.snapshot();await f.assume();const options=await f.options(),report=await f.report();assert.ok(options.assetAccounts);assert.equal(report.permissions.canCreate,false);await denied(t,'create permission revoked',()=>f.save(payload));assert.deepEqual(await f.snapshot(),before);
});
test('invalid life nonfinite residual and duplicate accounts reject before category code allocation',async t=>{
 await tx(t);await f.assume();const payload=await f.payload(),before=await f.snapshot();for(const patch of[{useful_life_months:0},{residual:'NaN'},{depreciation_account_id:payload.asset_account_id}]){await f.assume();await denied(t,'invalid category payload',()=>f.save({...payload,...patch}),'22023');}assert.deepEqual(await f.snapshot(),before);
});

test('a synthetic failure after the real code trigger is atomic and a legitimate retry fully rolls back',async t=>{
 await f.owner();const baseline=await f.snapshot();let open=false;t.after(async()=>{if(open)await f.db.exec('rollback;reset role');f.runtime.assertClean();});await f.db.exec('begin');open=true;
 await f.assume();const payload=await f.payload();await f.owner();
 await f.db.exec(`create function public.isolated_category_code_failure()returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $failure$
 begin
  if new.category_name like'SYNTHETIC CATEGORY AUTO %'then
   if new.category_code!~'^CAT-ACT-[0-9]{6}$'then raise exception using errcode='P1769',message='Actual category generator was not reached';end if;
   raise exception using errcode='P1768',message='Synthetic failure after actual category assignment';
  end if;return new;
 end $failure$;create trigger isolated_category_code_failure after insert on public.asset_category for each row execute function public.isolated_category_code_failure()`);
 const before=await f.snapshot();await f.assume();await denied(t,'late synthetic category failure',()=>f.save(payload),'P1768');assert.deepEqual(await f.snapshot(),before);
 await f.owner();await f.db.exec('drop trigger isolated_category_code_failure on public.asset_category;drop function public.isolated_category_code_failure()');assert.deepEqual(await f.catalog(),f.catalogBefore);
 await f.assume();const retry=await f.save(payload),row=await f.stored(retry.id);assert.match(row.category_code,/^CAT-ACT-\d{6}$/);assert.ok(!f.baselineCategoryIds.includes(String(retry.id)));await otherRelations(baseline);assert.notDeepEqual(await f.snapshot(),baseline);
 await f.db.exec('rollback;reset role');open=false;assert.deepEqual(await f.snapshot(),baseline);assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);assert.deepEqual(await f.catalog(),f.catalogBefore);
});

import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedFixedAssetOperatorRuntime}=await import('./fixtures/isolated-fixed-asset-operator-runtime.mjs');
const {beginAssetCase,assumeAssetOperator,deniedAssetSql,openingAssetPayload}=await import('./fixtures/setup-fixed-asset-operator.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedFixedAssetOperatorRuntime();db=await runtime.createDatabase();});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
const call=async(name,p)=>(await db.query('select '+name+'($1) value',[p])).rows[0].value;
const validate=()=>call('opening_balance_validate',openingAssetPayload());
test('permission entrypoint has no parent credentials and owns an empty working directory',()=>{
 assert.equal(process.cwd(),runtime.directory);
 for(const name of ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_PASSWORD','PGPASSWORD','DATABASE_URL','NODE_OPTIONS','SMTP_PASSWORD'])assert.equal(Object.hasOwn(process.env,name),false);
});
test('anonymous and service clients cannot invoke opening APIs or internal helpers',async t=>{
 await beginAssetCase(db,t);
 for(const role of ['anon','service_role']){
  await db.exec('reset role;set role '+role);
  for(const sql of ['select opening_balance_options()',"select opening_balance_validate('{}')",'select opening_balance_preview(1)','select opening_balance_post(1)','select opening_balance_reverse(1)','select opening_balance_rate(1,current_date)',"select opening_fixed_asset_stage(1,'[]')",'select opening_fixed_asset_create(1,1)'])await deniedAssetSql(db,sql);
 }
});
test('unassigned role, missing session and revoked company membership deny before mutation',async t=>{
 await beginAssetCase(db,t);
 for(const context of [[1,1,2],[5,1,1],[1,2,3]]){
  await assumeAssetOperator(db,...context);
  await deniedAssetSql(db,'select opening_balance_options()');await deniedAssetSql(db,'select opening_balance_validate($1)',[openingAssetPayload()]);
 }
 await db.exec("reset role;select set_config('request.jwt.claims','{}',false);set role authenticated");await deniedAssetSql(db,'select opening_balance_options()');
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from opening_balance_runs')).rows[0].n,0);
});
test('view-only role reads options without setup catalogues and cannot validate, post or reverse',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db,3);
 const options=(await db.query('select opening_balance_options() value')).rows[0].value;
 assert.equal(options.canView,true);assert.equal(options.canCreate,false);assert.equal(options.canReverse,false);
 for(const key of ['assetCategories','bankAccounts','pendingAccounts'])assert.equal(Object.hasOwn(options,key),false);
 await deniedAssetSql(db,'select opening_balance_validate($1)',[openingAssetPayload()]);
 for(const name of ['opening_balance_post','opening_balance_reverse'])await deniedAssetSql(db,'select '+name+'(0)');
});
test('create-only role runs actual validation and receives its protected preview without table consultation',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db,2);
 const options=(await db.query('select opening_balance_options() value')).rows[0].value;
 assert.equal(options.canView,false);assert.equal(options.canCreate,true);assert.equal(options.canReverse,false);
 const result=await validate();assert.equal(result.run.status,'VALIDATED');assert.equal(Number(result.summary.debit),100);
 assert.equal(result.costSummary.pendingCount,0,'Current December wrapper remains installed');
 assert.equal((await db.query('select count(*)::int n from opening_balance_runs')).rows[0].n,0);
 await deniedAssetSql(db,'select opening_balance_reverse($1)',[result.run.id]);
});
test('delete-only options permit reversal business checks independently from create and view',async t=>{
 await beginAssetCase(db,t);await db.exec('insert into user_roles values(1,4)');await assumeAssetOperator(db,4);
 const options=(await db.query('select opening_balance_options() value')).rows[0].value;
 assert.equal(options.canView,false);assert.equal(options.canCreate,false);assert.equal(options.canReverse,true);
 await deniedAssetSql(db,'select opening_balance_reverse(0)',[],'22023');await deniedAssetSql(db,'select opening_balance_validate($1)',[openingAssetPayload()]);
});
test('secured validate, post and reverse preserve balanced journals and idempotent posting',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);const validated=await validate();
 const posted=await call('opening_balance_post',validated.run.id);assert.ok(posted.run.journal_id);
 const repeated=await call('opening_balance_post',validated.run.id);assert.equal(repeated.run.journal_id,posted.run.journal_id);
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from journal where is_opening_balance')).rows[0].n,1);
 const journal=(await db.query('select total_debit,total_credit from journal where journal_id=$1',[posted.run.journal_id])).rows[0];
 assert.equal(Number(journal.total_debit),100);assert.equal(Number(journal.total_credit),100);
 await assumeAssetOperator(db);const reversed=await call('opening_balance_reverse',validated.run.id);assert.equal(reversed.run.status,'REVERSED');
});
test('membership in another company cannot disclose, post or reverse the first opening',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);const result=await validate();await assumeAssetOperator(db,1,2);
 for(const name of ['opening_balance_preview','opening_balance_post','opening_balance_reverse'])await deniedAssetSql(db,'select '+name+'($1)',[result.run.id]);
 assert.equal((await db.query('select count(*)::int n from opening_balance_runs')).rows[0].n,0);
});
test('declared company and non-finite asset values fail before staging',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);
 await deniedAssetSql(db,'select opening_balance_validate($1)',[{...openingAssetPayload(),expectedSubsidiaryId:2}]);
 for(const number of ['NaN','Infinity','-Infinity'])await deniedAssetSql(db,'select opening_balance_validate($1)',[{...openingAssetPayload(),assets:[{cost:number}]}],'22023');
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from opening_balance_runs')).rows[0].n,0);
});
test('direct DML is revoked and auxiliary RLS needs view on the selected company',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);const result=await validate();await db.exec('reset role');
 await db.query('insert into opening_fixed_asset_lines(run_id,asset_name,row_number) values($1,$2,1)',[result.run.id,'Synthetic opening item']);
 await assumeAssetOperator(db,3);assert.equal((await db.query('select count(*)::int n from opening_fixed_asset_lines')).rows[0].n,1);
 for(const sql of ["insert into opening_fixed_asset_lines default values","update opening_fixed_asset_lines set asset_name='Bypass'",'delete from opening_fixed_asset_lines'])await deniedAssetSql(db,sql);
 await assumeAssetOperator(db,2);assert.equal((await db.query('select count(*)::int n from opening_fixed_asset_lines')).rows[0].n,0);
 await assumeAssetOperator(db,3,2);assert.equal((await db.query('select count(*)::int n from opening_fixed_asset_lines')).rows[0].n,0);
});
test('closed fiscal period blocks posting after valid permission checks',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);const result=await validate();await db.exec('reset role;update fiscal_periods set gl_closed=true where fiscal_period_id=10');await assumeAssetOperator(db);
 await deniedAssetSql(db,'select opening_balance_post($1)',[result.run.id],'55000');await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from journal where is_opening_balance')).rows[0].n,0);
});

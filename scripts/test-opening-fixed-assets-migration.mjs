import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedFixedAssetOperatorRuntime}=await import('./fixtures/isolated-fixed-asset-operator-runtime.mjs');
const {beginAssetCase,assumeAssetOperator,deniedAssetSql,openingAssetPayload}=await import('./fixtures/setup-fixed-asset-operator.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedFixedAssetOperatorRuntime();db=await runtime.createDatabase();});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,p=[])=>(await db.query(sql,p)).rows[0].value;
const definition=signature=>value('select pg_get_functiondef($1::regprocedure) value',[signature]);
const asset=()=>({sourceRow:2,assetNumber:'AUTO',name:'Synthetic opening asset',categoryCode:'CAT1',location:'1',currency:'USD',purchaseDate:'2026-06-01',serviceDate:'2026-06-01',cost:'1200',accumulatedDepreciation:'200',bookValue:'1000',depreciatedMonths:'2'});
async function draft(){return (await db.query("insert into opening_balance_runs(subsidiary_id,opening_date,status) values(1,'2026-09-30','VALIDATED') returning id")).rows[0].id;}
test('fixed-asset migration entrypoint retains protected current public and private function signatures',async()=>{
 for(const signature of ['opening_balance_assert_access(text)','validate_opening_asset_link()','validate_opening_depreciation_link()','protect_opening_fixed_asset_values()','protect_opening_asset_depreciation()','opening_fixed_asset_stage(bigint,jsonb)','opening_fixed_asset_reconciliation(bigint)','opening_fixed_asset_create(bigint,bigint)','opening_balance_validate(jsonb)','opening_balance_preview(bigint)','opening_balance_post(bigint)','opening_balance_reverse(bigint)','protect_opening_journal_mutation()','fixed_asset_period_depreciation(numeric,numeric,integer,text,integer,numeric)'])assert.ok(await value('select to_regprocedure($1)::text value',['public.'+signature]));
 for(const name of ['validate','preview','post','reverse'])assert.match(await definition('public.opening_balance_'+name+'('+(name==='validate'?'jsonb':'bigint')+')'),/pending_cost_private/);
 assert.match(await definition('pending_cost_private.opening_validate_before_costs(jsonb)'),/opening_balance_private/);
});
test('traceability columns and all six staged category snapshots are present',async()=>{
 const columns=(await db.query("select table_name,column_name from information_schema.columns where table_schema='public' and table_name=any($1)",[['asset','asset_depreciation','opening_fixed_asset_lines']])).rows;
 for(const[table,name]of [['asset','opening_run_id'],['asset','is_opening_balance'],['asset_depreciation','opening_run_id'],['asset_depreciation','is_opening_balance'],['asset_depreciation','depreciated_months'],...['asset_account_id','depreciation_account_id','expense_account_id','useful_life_months','depreciation_method','residual_value_percentage'].map(n=>['opening_fixed_asset_lines','category_'+n])])assert.ok(columns.some(r=>r.table_name===table&&r.column_name===name),table+'.'+name);
});
test('real consistency constraints reject forged opening flags and traceability links',async t=>{
 await beginAssetCase(db,t);
 const names=(await db.query("select conname from pg_constraint where conname=any($1)",[['asset_opening_balance_consistency','asset_opening_reversal_consistency','asset_depreciation_opening_consistency']])).rows.map(r=>r.conname);assert.equal(names.length,3);
 await db.exec("select set_config('app.opening_balance_internal','1',true)");
 await deniedAssetSql(db,'update asset set is_opening_balance=true where asset_id=1',[],'23514');
 await deniedAssetSql(db,"update asset set opening_reversed_at=now() where asset_id=1",[],'23514');
 await deniedAssetSql(db,'insert into asset_depreciation(asset_id,is_opening_balance) values(1,true)',[],'23514');
});
test('six real opening protection triggers bind to the intended tables and operations',async()=>{
 const expected={validate_opening_asset_link_trigger:'asset',validate_opening_depreciation_link_trigger:'asset_depreciation',a_protect_opening_journal_record:'journal',a_protect_opening_journal_lines:'journal_line',a_protect_opening_gl_impacts:'gl_impact',a_protect_opening_transactions:'transaction'};
 const triggers=(await db.query("select tgname,c.relname,pg_get_triggerdef(t.oid) definition from pg_trigger t join pg_class c on c.oid=t.tgrelid where not tgisinternal and tgname=any($1)",[Object.keys(expected)])).rows;assert.equal(triggers.length,6);
 for(const row of triggers){assert.equal(row.relname,expected[row.tgname]);assert.match(row.definition,/BEFORE/);}
 assert.match(triggers.find(r=>r.relname==='transaction').definition,/UPDATE|DELETE/);
});
test('regular and opening depreciation coexist in one period while each business key remains unique',async t=>{
 await beginAssetCase(db,t);const run=await draft();await db.exec("select set_config('app.opening_balance_internal','1',true)");
 await db.query('update asset set is_opening_balance=true,opening_run_id=$1 where asset_id=1',[run]);
 await db.exec("insert into asset_depreciation(asset_id,fiscal_period_id,is_opening_balance,depreciation_amount) values(1,10,false,100)");
 await db.query("insert into asset_depreciation(asset_id,fiscal_period_id,is_opening_balance,opening_run_id,depreciation_amount) values(1,10,true,$1,200)",[run]);
 await deniedAssetSql(db,"insert into asset_depreciation(asset_id,fiscal_period_id,is_opening_balance) values(1,10,false)",[],'23505');
 await deniedAssetSql(db,"insert into asset_depreciation(asset_id,fiscal_period_id,is_opening_balance,opening_run_id) values(1,10,true,$1)",[run],'23505');
 assert.equal((await db.query('select count(*)::int n from asset_depreciation where asset_id=1')).rows[0].n,2);
});
test('partial opening-run uniqueness permits reversed history and only one active run',async t=>{
 await beginAssetCase(db,t);await db.exec("insert into opening_balance_runs(subsidiary_id,status) values(1,'REVERSED'),(1,'REVERSED'),(1,'DRAFT')");
 await deniedAssetSql(db,"insert into opening_balance_runs(subsidiary_id,status) values(1,'VALIDATED')",[],'23505');
 assert.equal((await db.query("select count(*)::int n from opening_balance_runs where status='REVERSED'")).rows[0].n,2);
});
test('internal asset staging freezes actual category configuration and historical consumption',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);await db.exec('reset role');const run=await draft();
 assert.equal(await value('select opening_fixed_asset_stage($1,$2) value',[run,[asset()]]),1);
 const row=(await db.query('select * from opening_fixed_asset_lines where run_id=$1',[run])).rows[0];
 assert.equal(row.category_asset_account_id,201);assert.equal(row.category_depreciation_account_id,202);assert.equal(row.category_expense_account_id,203);assert.equal(row.category_useful_life_months,12);assert.equal(Number(row.category_residual_value_percentage),0);assert.equal(row.category_depreciation_method,'Línea Recta');assert.equal(row.depreciated_months,2);assert.equal(Number(row.book_value_control),1000);
});
test('changed posting-account availability blocks staged creation without inserting an asset',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);await db.exec('reset role');const run=await draft();
 await value('select opening_fixed_asset_stage($1,$2) value',[run,[asset()]]);
 const before=(await db.query('select count(*)::int n from asset')).rows[0].n;
 await db.exec('update account_subsidiaries set is_active=false where account_id=201 and subsidiary_id=1');
 await deniedAssetSql(db,'select opening_fixed_asset_create($1,10)',[run],'P0001');
 assert.equal((await db.query('select count(*)::int n from asset')).rows[0].n,before);
});
test('opening asset and historical depreciation links cannot cross the owning run',async t=>{
 await beginAssetCase(db,t);const run=await draft();const foreign=(await db.query("insert into opening_balance_runs(subsidiary_id,status) values(2,'VALIDATED') returning id")).rows[0].id;
 await db.exec("select set_config('app.opening_balance_internal','1',true)");
 await deniedAssetSql(db,'update asset set is_opening_balance=true,opening_run_id=$1 where asset_id=1',[foreign],'P0001');
 await db.query('update asset set is_opening_balance=true,opening_run_id=$1 where asset_id=1',[run]);
 await deniedAssetSql(db,'insert into asset_depreciation(asset_id,is_opening_balance,opening_run_id) values(1,true,$1)',[foreign],'P0001');
});
test('opening subledger values and historical rows remain immutable outside the trusted flow',async t=>{
 await beginAssetCase(db,t);const run=await draft();await db.exec("select set_config('app.opening_balance_internal','1',true)");
 await db.query('update asset set is_opening_balance=true,opening_run_id=$1 where asset_id=1',[run]);
 await db.query('insert into asset_depreciation(asset_id,is_opening_balance,opening_run_id,depreciation_amount) values(1,true,$1,200)',[run]);
 await db.exec("select set_config('app.opening_balance_internal','',true)");
 for(const sql of ['update asset set purchase_cost=1300 where asset_id=1','delete from asset where asset_id=1','update asset_depreciation set depreciation_amount=1 where asset_id=1','delete from asset_depreciation where asset_id=1'])await deniedAssetSql(db,sql,[],'P0001');
 assert.equal(Number((await db.query('select purchase_cost from asset where asset_id=1')).rows[0].purchase_cost),1200);
});
test('posted opening journal, lines, ledger and transaction reject owner-side external mutation',async t=>{
 await beginAssetCase(db,t);await assumeAssetOperator(db);const validated=await value('select opening_balance_validate($1) value',[openingAssetPayload()]);const posted=await value('select opening_balance_post($1) value',[validated.run.id]);await db.exec('reset role');
 const row=(await db.query('select journal_id,transaction_id from journal where journal_id=$1',[posted.run.journal_id])).rows[0];
 for(const[sql,id]of [['update journal set total_debit=1 where journal_id=$1',row.journal_id],['delete from journal_line where journal_id=$1',row.journal_id],['delete from gl_impact where transaction_id=$1',row.transaction_id],['delete from "transaction" where transaction_id=$1',row.transaction_id]])await deniedAssetSql(db,sql,[id],'P0001');
});
test('financial helpers retain arithmetic and protected execution privileges',async()=>{
 assert.equal(Number(await value("select fixed_asset_period_depreciation(1200,0,12,'Línea Recta',2,200) value")),100);
 assert.equal(Number(await value("select fixed_asset_period_depreciation(1200,0,12,'No Depreciable',0,0) value")),0);
 for(const signature of ['opening_fixed_asset_create(bigint,bigint)','opening_balance_rate(bigint,date)','protect_opening_journal_mutation()','fixed_asset_period_depreciation(numeric,numeric,integer,text,integer,numeric)'])assert.equal(await value("select has_function_privilege('authenticated',$1,'execute') value",[signature]),false,signature);
 assert.equal(await value("select has_function_privilege('authenticated','opening_balance_preview(bigint)','execute') value"),true);
});

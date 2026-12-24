
import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated fixed asset report tests accept no arguments.\n');process.exit(2);}
const {setupFixedAssetReportsIsolated}=await import('./fixtures/setup-fixed-asset-reports-isolated.mjs');
// Seven UI routes and PDF/Excel/CSV labels were only printed by the original.
// This operator tests the SQL dataset. Owner auxiliary seeds are read oracles.
let f;before(async()=>{f=await setupFixedAssetReportsIsolated();});after(async()=>{if(f)await f.close();});
const keys=['assets','depreciations','movements','reconciliation','projection','impairments','disposals','assetOptions'];
const eq=async(a,b)=>assert.equal(await f.value('select $1::numeric=$2::numeric value',[a,b]),true,String(a)+' != '+b);
async function transaction(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);f.runtime.assertClean();});await f.assume();}
async function rejected(run,codes='42501'){await f.db.exec('savepoint denied_report');try{await assert.rejects(run,error=>{assert.ok([codes].flat().includes(error.code),String(error.code)+': '+error.message);return true;});}finally{await f.db.exec('rollback to savepoint denied_report;release savepoint denied_report');}}
async function report(filters){const before=await f.reportSnapshot();await f.db.exec('set role authenticated');const result=await f.report(filters);for(const key of keys)assert.ok(Array.isArray(result[key]),key);assert.deepEqual(await f.reportSnapshot(),before,'Chosen relations remain unchanged by the report');return result;}
const pick=(rows,id,key='id')=>rows.find(row=>Number(row[key])===Number(id));

test('current analytics preserves protected wrappers identity GL numbering and the original eight-array dataset',async t=>{
 await transaction(t);assert.equal(f.reportComposition.addedFunctions.length,2);assert.equal(f.reportComposition.reportBodies.length,2);assert.ok(f.reportComposition.preservedFunctionCount>30);assert.equal(f.reportComposition.newColumns.length,1);assert.deepEqual(await f.glCatalogue(),f.glBefore);assert.equal(f.composition.runtimeBodies.length,2);
 const result=await report();assert.equal(Number(result.subsidiary.id),1);assert.equal(result.subsidiary.currency,'USD');assert.ok(result.assets.some(row=>row.number==='A1'));assert.equal(result.assets.some(row=>row.number==='A3'),false);
});
test('real opening appears at its opening date and excludes accumulated opening history from period depreciation',async t=>{
 await transaction(t);const opened=await f.opened(),id=opened.assets[0].asset_id;
 await f.assume();const before=await report({from:'2026-01-01',to:'2026-09-29'});assert.equal(pick(before.assets,id),undefined);assert.equal(before.movements.some(row=>row.number===opened.assets[0].asset_number),false);
 await f.assume();const result=await report({from:'2026-09-30',to:'2026-09-30'}),asset=pick(result.assets,id);assert.ok(asset);assert.equal(asset.openingBalance,true);await eq(asset.cost,1200);await eq(asset.accumulated,120);await eq(asset.periodDepreciation,0);await eq(asset.bookValue,1080);assert.equal(pick(result.depreciations,id,'assetId'),undefined);assert.ok(result.movements.some(row=>row.number===asset.number&&row.type==='SALDO INICIAL'&&row.date==='2026-09-30'));
});

test('real regular depreciation separates opening history with six-decimal accumulation and the current projection',async t=>{
 await transaction(t);const opened=await f.opened(),id=opened.assets[0].asset_id;await f.assume();assert.equal(Number((await f.depreciate('2026-10-31',[id])).processed),1);await f.assume();const result=await report({from:'2026-10-01',to:'2026-10-31'}),asset=pick(result.assets,id),depreciation=pick(result.depreciations,id,'assetId'),projection=pick(result.projection,id,'assetId');assert.ok(depreciation?.journalId);await eq(depreciation.amount,'98.181818');await eq(asset.accumulated,'218.181818');await eq(asset.periodDepreciation,'98.181818');await eq(asset.bookValue,'981.818182');await eq(projection.monthly,'98.181818');await eq(projection.remaining,'981.818182');await eq(projection.remainingMonths,10);
 await f.assume();const later=await report({from:'2026-11-01',to:'2026-11-30'});await eq(pick(later.assets,id).accumulated,'218.181818');await eq(pick(later.assets,id).periodDepreciation,0);assert.equal(pick(later.depreciations,id,'assetId'),undefined);
});
test('account reconciliation uses actual frozen opening balances and excludes non-primary or inactive-book read sentinels',async t=>{
 await transaction(t);await f.opened();await f.assume();const initial=await report({from:'2026-09-30',to:'2026-09-30'});const cost=initial.reconciliation.find(row=>String(row.assetAccount).startsWith('1500')),depreciation=initial.reconciliation.find(row=>String(row.depreciationAccount).startsWith('1590'));assert.ok(cost&&depreciation);await eq(cost.registerCost,1200);await eq(cost.ledgerCost,1200);await eq(cost.costDifference,0);await eq(depreciation.registerDepreciation,120);await eq(depreciation.ledgerDepreciation,120);
 await f.owner();await f.db.exec('insert into accounting_books(accounting_book_id,subsidiary_id,is_primary,is_active)values(71,1,false,true),(72,1,true,false)');
 await f.db.exec("insert into gl_impact(account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id)select 201,1,10,book,9999,0,9999,0,date'2026-09-30',1 from unnest(array[71,72])book union all select 202,1,10,book,0,9999,0,9999,date'2026-09-30',1 from unnest(array[71,72])book");
 await f.assume();assert.deepEqual((await report({from:'2026-09-30',to:'2026-09-30'})).reconciliation,initial.reconciliation);
});

test('assetId retains the two-array filter contract while movements projection and options use company scope',async t=>{
 await transaction(t);const opened=await f.opened(),id=opened.assets[0].asset_id;await f.assume();await f.depreciate('2026-10-31',[id]);await f.assume();const result=await report({assetId:id});assert.deepEqual(result.assets.map(row=>Number(row.id)),[Number(id)]);assert.ok(result.depreciations.length>0);assert.ok(result.depreciations.every(row=>Number(row.assetId)===Number(id)));assert.ok(result.assetOptions.some(row=>Number(row.id)!==Number(id)));assert.ok(result.projection.some(row=>Number(row.assetId)!==Number(id)));assert.ok(result.movements.some(row=>row.number==='A1'));assert.equal(result.assetOptions.some(row=>row.number==='A3'),false);
});
test('actual opening reversal takes effect at its opening date and retains equal opposite movement history',async t=>{
 await transaction(t);const opened=await f.opened(),id=opened.assets[0].asset_id;await f.assume();await f.reverse(opened.run.id);const stored=await f.stored(opened.run.id);assert.ok(stored.assets[0].opening_reversed_at);
 assert.equal(await f.value('select a.opening_reversed_at::date=r.opening_date value from asset a join opening_balance_runs r on r.id=a.opening_run_id where a.asset_id=$1',[id]),true);await f.assume();const atCutoff=await report({from:'2026-09-30',to:'2026-09-30'});assert.equal(pick(atCutoff.assets,id),undefined);const movements=atCutoff.movements.filter(row=>row.number===stored.assets[0].asset_number);assert.equal(movements.length,2);assert.ok(movements.some(row=>row.type==='SALDO INICIAL'&&Number(row.amount)===1200));assert.ok(movements.some(row=>row.type==='REVERSIÓN DE APERTURA'&&Number(row.amount)===-1200));assert.equal(movements.reduce((sum,row)=>sum+Number(row.amount),0),0);await f.assume();const current=await report();assert.equal(pick(current.assets,id),undefined);assert.equal(pick(current.assetOptions,id),undefined);assert.equal(pick(current.projection,id,'assetId'),undefined);assert.ok(current.movements.some(row=>row.number===stored.assets[0].asset_number&&row.type==='REVERSIÓN DE APERTURA'&&Number(row.amount)===-1200));
});

test('owner auxiliary impairment and revaluation rows exercise only report date and carrying-value projections',async t=>{
 await transaction(t);const opened=await f.opened(),id=opened.assets[0].asset_id;await f.owner();
 await f.db.query("insert into asset_impairment(impairment_id,asset_id,assessment_date,carrying_amount,recoverable_amount,impairment_loss,note)values(9101,$1,'2026-10-10',1080,1050,30,'Synthetic read oracle'),(9102,$1,'2026-11-10',1050,750,300,'Future read oracle')",[id]);
 await f.db.query("insert into asset_revaluation(revaluation_id,asset_id,revaluation_date,previous_value,new_value,revaluation_amount,note)values(9101,$1,'2026-10-10',1200,1250,50,'Synthetic revaluation read oracle'),(9102,$1,'2026-11-10',1250,1750,500,'Future read oracle')",[id]);
 await f.assume();const result=await report({from:'2026-10-01',to:'2026-10-31'}),asset=pick(result.assets,id);await eq(asset.cost,1200);await eq(asset.impairment,30);await eq(asset.bookValue,1050);assert.deepEqual(result.impairments.map(row=>Number(row.loss)),[30]);const movements=result.movements.filter(row=>row.type==='REVALUACIÓN');assert.equal(movements.length,1);await eq(movements[0].amount,50);
});
test('current disposal report enrichment distinguishes sales current exits and reversed auxiliary exits without posting them',async t=>{
 await transaction(t);await f.owner();await f.db.exec("update asset set status='BAJA'where asset_id=1;insert into asset_disposal(disposal_id,asset_id,disposal_date,disposal_type,sale_amount,gain_loss_amount,reversed_at)values(9201,1,'2026-10-10','BAJA',0,-1200,null),(9202,1,'2026-10-11','VENTA',1300,100,null),(9203,1,'2026-10-12','BAJA',0,-1200,'2026-12-01')");
 await f.assume();const result=await report({from:'2026-10-01',to:'2026-10-31'});assert.equal(pick(result.assets,1).status,'BAJA');assert.equal(pick(result.assets,1).exitType,'Venta');assert.deepEqual(result.disposals.map(row=>[row.type,row.reversed]).sort(),[['BAJA',false],['BAJA',true],['VENTA',false]].sort());for(const kind of['BAJA','VENTA','SALIDA REVERSADA'])assert.ok(result.movements.some(row=>row.number==='A1'&&row.type===kind));
 await f.assume();const catalog=await f.value("select public.fixed_asset_report('{}'::jsonb)value");assert.equal(pick(catalog.rows,1).exitType,'Venta');
});

test('selected company scope excludes foreign cards and ignores a spoofed subsidiary filter while foreign assetId is refused',async t=>{
 await transaction(t);await f.assume(1,1,2);const result=await report({subsidiaryId:1});assert.equal(Number(result.subsidiary.id),2);assert.ok(result.assets.some(row=>row.number==='A3'));assert.equal(result.assets.some(row=>row.number==='A1'),false);assert.ok(result.assetOptions.every(row=>row.number!=='A1'&&row.number!=='A2'));await f.assume(1,1,2);await rejected(()=>f.report({assetId:1}));await f.assume();await rejected(()=>f.report({assetId:3}));
});

test('report view is independent of asset creation and a genuine read-only role can inspect the dataset',async t=>{
 await transaction(t);await f.assume(1,3);assert.equal(Number((await report()).subsidiary.id),1);await f.assume(1,2);await rejected(()=>f.report());await f.owner();assert.equal(await f.value("select can_create value from role_access_matrix where role_id=2 and resource_key='fixed-assets:assets'"),true);
});
test('the selected role cannot borrow another assigned role report permission after its own exact grant is removed',async t=>{
 await transaction(t);await f.owner();await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='fixed-assets:reports'");await f.assume();await rejected(()=>f.report());await f.assume(1,3);assert.equal(Number((await report()).subsidiary.id),1);
});

test('native identity rejects wrong device missing claims revoked session role company membership or inactive user',async t=>{
 await transaction(t);const attempts=[()=>f.assume(1,1,1,2),async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");},async()=>{await f.assume();await f.db.exec('reset role;update sessions set revoked_at=now()where user_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_roles where user_id=1 and role_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');},async()=>{await f.assume();await f.db.exec('reset role;update users set is_active=false where user_id=1');}];
 for(const prepare of attempts){await f.owner();await f.db.exec('savepoint report_actor');await prepare();const before=await f.reportSnapshot();await f.db.exec('set role authenticated');await rejected(()=>f.report());assert.deepEqual(await f.reportSnapshot(),before);await f.db.exec('rollback to report_actor;release report_actor');}
});

test('anonymous service and direct private report or cross-company helper delegates retain their actual ACL closure',async t=>{
 await transaction(t);for(const role of['anon','service_role']){await f.owner();await f.db.query("select set_config('request.jwt.claims','{}',false)");await f.db.exec('set role '+role);await rejected(()=>f.report());}
 await f.assume();for(const sql of["select asset_master_private.fixed_asset_analytics('{}')","select public.fixed_asset_account_reconciliation(2,'2026-10-31')","select asset_operation_private.exit_label(1)"])await rejected(()=>f.db.query(sql));
 await f.owner();assert.equal(await f.value("select has_function_privilege('authenticated','public.fixed_asset_analytics(jsonb)','execute')value"),true);
});
test('malformed dates and nonnumeric asset filters fail atomically before any report-side financial writes',async t=>{
 await transaction(t);const before=await f.reportSnapshot();for(const filters of[{from:'not-a-date'},{to:'not-a-date'},{assetId:'not-an-id'}]){await f.assume();await rejected(()=>f.report(filters),['22007','22008','22P02']);assert.deepEqual(await f.reportSnapshot(),before);}
});

test('an empty historical window preserves all array types while options and projection retain their current contract',async t=>{
 await transaction(t);const result=await report({from:'1900-01-01',to:'1900-01-02'});for(const key of['assets','depreciations','movements','impairments','disposals'])assert.deepEqual(result[key],[]);assert.ok(result.assetOptions.some(row=>row.number==='A1'));assert.ok(result.projection.some(row=>row.number==='A1'));
});

test('actual opening depreciation and repeated report reads roll back every chosen relation without lingering capabilities',async t=>{
 await f.owner();const baseline=await f.reportSnapshot();let open=false;t.after(async()=>{if(open)await f.db.exec('rollback;reset role');f.runtime.assertClean();});await f.db.exec('begin');open=true;
 const opened=await f.opened(),id=opened.assets[0].asset_id;await f.assume();await f.depreciate('2026-10-31',[id]);const changed=await f.reportSnapshot();assert.notDeepEqual(changed,baseline);await f.assume();const first=await report({assetId:id});await f.assume();assert.deepEqual(await report({assetId:id}),first);assert.deepEqual(await f.reportSnapshot(),changed);
 await f.db.exec('rollback;reset role');open=false;assert.deepEqual(await f.reportSnapshot(),baseline);assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});



import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated fixed asset workflow tests accept no arguments.\n');process.exit(2);}
const {setupFixedAssetsWorkflowIsolated}=await import('./fixtures/setup-fixed-assets-workflow-isolated.mjs');
// Ordinary master and monthly depreciation only. Current report enrichments,
// capitalization and disposal completion belong to their separate cohorts.
let metadataObserved=false;let f;before(async()=>{f=await setupFixedAssetsWorkflowIsolated();});after(async()=>{if(f)await f.close();});
const eq=async(a,b)=>assert.equal(await f.value('select $1::numeric=$2::numeric value',[a,b]),true,String(a)+' != '+b);
async function transaction(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');await f.preserved();assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);f.runtime.assertClean();});await f.assume();}
async function rejected(run,codes='42501',message,phase){await f.db.exec('savepoint denied_workflow');try{await assert.rejects(run,error=>{assert.ok([codes].flat().includes(error.code),String(error.code)+': '+error.message);if(message)assert.match(error.message,message);if(phase)assert.match(error.where??'',phase);return true;});}finally{await f.db.exec('rollback to savepoint denied_workflow;release savepoint denied_workflow');}}
async function atomic(run,codes='42501',message,phase){const before=await f.workflowSnapshot();await f.db.exec('set role authenticated');await rejected(run,codes,message,phase);assert.deepEqual(await f.workflowSnapshot(),before);}
async function posted(own,actor=[1,1]){
 await f.assume(...actor);const result=await f.post(own.id);assert.equal(Number(result.processed),1);assert.equal(Number(result.cutCompleted),0);const history=await f.history(own.id);assert.equal(history.length,1);const row=history[0];assert.ok(row.journal_id&&row.gl_impact_id);await eq(row.depreciation_amount,100);await eq(row.accumulated_depreciation,100);assert.equal(row.is_opening_balance,false);await eq(row.depreciated_months,1);assert.equal(row.posted_date,'2026-10-31');assert.equal(Number(row.fiscal_period_id),10);
 const ledger=await f.ledger(row.journal_id);assert.equal(ledger.lines.length,2);assert.equal(ledger.impacts.length,2);assert.equal(ledger.header.status,'CONTABILIZADO');assert.equal(ledger.header.journal_date,'2026-10-31');assert.equal(ledger.header.journal_number,ledger.transaction.tran_number);await eq(ledger.header.total_debit,100);await eq(ledger.header.total_credit,100);await eq(ledger.transaction.total_amount,100);await eq(ledger.header.exchange_rate,1);assert.equal(Number(ledger.header.currency_id),1);assert.equal(Number(ledger.transaction.currency_id),1);assert.equal(String(ledger.transaction.transaction_id),String(ledger.header.transaction_id));assert.equal(Number(ledger.transaction.fiscal_period_id),10);
 // Current Dec18 generic GL writer omits optional original_currency_id; local amounts and native FX remain equal at header rate1.
 const debit=ledger.impacts.find(row=>Number(row.debit_amount)>0),credit=ledger.impacts.find(row=>Number(row.credit_amount)>0);assert.ok(debit&&credit);await eq(debit.debit_amount,100);await eq(credit.credit_amount,100);await eq(debit.debit_fx,100);await eq(credit.credit_fx,100);assert.equal(Number(debit.account_id),Number(own.category.depreciation_expense_account_id));assert.equal(Number(credit.account_id),Number(own.category.depreciation_account_id));if(!metadataObserved){console.log('# own-depreciation-gl-metadata '+JSON.stringify({journalCurrency:ledger.header.currency_id,transactionCurrency:ledger.transaction.currency_id,impacts:ledger.impacts.map(({account_id,subsidiary_id,accounting_book_id,original_currency_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date})=>({account_id,subsidiary_id,accounting_book_id,original_currency_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date}))}));metadataObserved=true;}for(const impact of ledger.impacts){assert.equal(Number(impact.subsidiary_id),1);assert.equal(Number(impact.accounting_book_id),1);assert.equal(impact.original_currency_id,null,'Current generic local depreciation GL leaves optional original_currency_id unset');assert.equal(Number(impact.original_currency_id??ledger.header.currency_id),1);assert.equal(impact.posting_date,'2026-10-31');}assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);return{result,history,row,ledger};
}

test('frozen ordinary workflow preserves native gates real numbering GL bindings and local option contracts',async t=>{
 await transaction(t);await f.preserved();await f.assume();const options=await f.options();assert.equal(Number(options.subsidiary.id),1);assert.ok(options.categories.length&&options.locations.length);assert.equal(options.currencies.length,1);assert.equal(String(options.currencies[0].id),String(options.subsidiary.currencyId));assert.ok(options.departments.every(row=>['Interno','Cliente'].includes(row.type)));assert.equal(f.composition.runtimeBodies.length,2);assert.equal(f.categoryComposition.gate.retired,true);assert.deepEqual(await f.glCatalogue(),f.glBefore);assert.deepEqual(await f.catalog(),f.workflowComposition.catalogBefore);
});

test('a category and ordinary master created through their public writers receive an actual ACT number report row and initial schedule',async t=>{
 await transaction(t);const own=await f.own();assert.match(own.asset.asset_number,/^ACT-\d{6}$/);assert.equal(own.asset.asset_number,own.saved.number);await eq(own.asset.purchase_cost,1200);await eq(own.category.useful_life_months,12);await eq(own.category.residual_value_percentage,0);assert.equal(own.asset.subsidiary_id,1);assert.equal(own.asset.currency_id,1);await f.assume();assert.ok((await f.report({search:own.asset.asset_number})).rows.some(row=>Number(row.id)===own.id));const detail=await f.detail(own.id);assert.equal(detail.asset.hasDepreciations,false);assert.equal(detail.schedule.length,12);assert.ok(detail.schedule.every(row=>row.status==='PROYECTADA'));await eq(detail.schedule[0].amount,100);await eq(detail.schedule.at(-1).bookValue,0);assert.deepEqual(await f.history(own.id),[]);
});

test('preview and regular monthly posting affect only the requested own asset and produce two real balanced GL impacts',async t=>{
 await transaction(t);const own=await f.own();await f.owner();const others=await f.rows('select *from asset_depreciation where asset_id<>$1 order by depreciation_id',[own.id]);await f.assume();const preview=await f.preview('2026-10-31'),row=preview.rows.find(row=>Number(row.id)===own.id);assert.ok(row);assert.equal(row.processed,false);await eq(row.amount,100);await posted(own);assert.deepEqual(await f.rows('select *from asset_depreciation where asset_id<>$1 order by depreciation_id',[own.id]),others);
});

test('repeating the same real depreciation period consumes no new history journals GL or sequence values',async t=>{
 await transaction(t);const own=await f.own();await posted(own);const before=await f.workflowSnapshot();await f.assume();const result=await f.post(own.id);assert.equal(Number(result.processed),0);assert.equal(Number(result.cutCompleted),0);assert.deepEqual(await f.workflowSnapshot(),before);await f.assume();assert.equal((await f.preview('2026-10-31')).rows.find(row=>Number(row.id)===own.id).processed,true);
});

test('the actual monthly detail combines one posted amount with eleven future periods and closes exactly at zero book value',async t=>{
 await transaction(t);const own=await f.own();await posted(own);await f.assume();const detail=await f.detail(own.id);assert.equal(detail.asset.hasDepreciations,true);assert.equal(detail.schedule.length,12);assert.equal(detail.schedule.filter(row=>row.status==='CONTABILIZADA').length,1);assert.equal(detail.schedule.filter(row=>row.status==='PROYECTADA').length,11);assert.equal(detail.schedule[0].period,'2026-10');assert.equal(detail.schedule.at(-1).period,'2027-09');for(const row of detail.schedule)await eq(row.amount,100);await eq(detail.schedule.at(-1).accumulated,1200);await eq(detail.schedule.at(-1).bookValue,0);
});

test('invalid master values and inconsistent dates fail atomically before creating another own asset',async t=>{
 await transaction(t);const own=await f.own();for(const patch of[{name:'  '},{cost:-1},{cost:'NaN'},{cost:'Infinity'},{rate:0},{rate:2},{status:'OTHER'},{purchase_date:null},{service_date:'2026-09-30'},{purchase_date:'not-a-date'}]){await f.assume();const payload=f.assetPayload(own.categoryId,patch);await atomic(()=>f.save(payload),['22023','22007','22008','22P02']);}
});

test('master categories locations functional currency and subsidiary hints obey their current company boundary',async t=>{
 await transaction(t);const own=await f.own();for(const patch of[{category_id:999999},{location_id:999999},{currency_id:2},{subsidiary_id:2}]){await f.assume();await atomic(()=>f.save(f.assetPayload(own.categoryId,patch)));}await f.assume();await f.categorySave({...own.categoryPayload,active:false},own.categoryId);await f.assume();assert.equal((await f.options()).categories.some(row=>Number(row.id)===own.categoryId),false);await atomic(()=>f.save(f.assetPayload(own.categoryId)));
});

test('inactive own assets and the actual non-depreciable branch create no periodic accounting work',async t=>{
 await transaction(t);const inactive=await f.own();await f.assume();await f.save({...inactive.payload,status:'INACTIVO'},inactive.id);const nondepreciable=await f.own({categoryPatch:{method:'No Depreciable',expense_account_id:null,residual:0}});const before=await f.workflowSnapshot();await f.assume();const preview=await f.preview('2026-10-31');assert.equal(preview.rows.some(row=>[inactive.id,nondepreciable.id].includes(Number(row.id))),false);const result=await f.run('2026-10-31',[inactive.id,nondepreciable.id]);assert.equal(Number(result.processed),0);assert.deepEqual(await f.workflowSnapshot(),before);
});

test('closed GL-closed inactive and absent posting periods reject the actual run without new financial rows',async t=>{
 await transaction(t);const own=await f.own();for(const field of['is_closed','gl_closed','is_inactive']){await f.owner();await f.db.exec('savepoint period_input');await f.db.exec('update fiscal_periods set '+field+'=true where fiscal_period_id=10');await f.assume();await atomic(()=>f.post(own.id),'55000',/per[ií]odo.*abierto/i);await f.db.exec('rollback to period_input;release period_input');}for(const date of[null,'2199-10-31']){await f.assume();await atomic(()=>f.post(own.id,date),'55000',/per[ií]odo.*abierto/i);}
});

test('invalid repeated empty and unavailable asset selections reject the whole posting request atomically',async t=>{
 await transaction(t);const own=await f.own();for(const ids of[null,{},[],[own.id,own.id],[-1],[0],['not-an-id'],[999999],[3,own.id]]){await f.assume();await atomic(()=>f.run('2026-10-31',ids),['22023','22P02','42501']);}
});

test('real public master guards freeze depreciated own cost category and dates while earlier currency and rate validation stays distinct',async t=>{
 await transaction(t);const own=await f.own();await posted(own);const alternative=await f.own();for(const patch of[{cost:1201},{category_id:alternative.categoryId},{purchase_date:'2026-09-30'},{service_date:'2026-10-02'}]){await f.assume();await atomic(()=>f.save({...own.payload,...patch},own.id),'55000',/hist[oó]ricos|depreciad|apertura/i,/asset_master_private\.save_validated_asset/);}await f.assume();await atomic(()=>f.save({...own.payload,currency_id:2},own.id));await f.assume();await atomic(()=>f.save({...own.payload,rate:2},own.id),'22023');
});

test('the actual owner trigger rejects cost tampering and authenticated raw asset or accounting-history deletion remains denied',async t=>{
 await transaction(t);const own=await f.own();await posted(own);await f.owner();const before=await f.workflowSnapshot();await rejected(()=>f.db.query('update asset set purchase_cost=purchase_cost+1 where asset_id=$1',[own.id]),'P0001',/depreciaciones contabilizadas/i,/protect_depreciated_asset_values/);assert.deepEqual(await f.workflowSnapshot(),before);
 await f.assume();for(const sql of['update asset set purchase_cost=purchase_cost+1 where asset_id=$1','delete from asset where asset_id=$1','delete from asset_depreciation where asset_id=$1']){await atomic(()=>f.db.query(sql,[own.id]));await f.assume();}assert.deepEqual(await f.workflowSnapshot(),before);
});

test('allowed descriptive and generic master edits keep the real posted history and GL unchanged',async t=>{
 await transaction(t);const own=await f.own(),post=await posted(own);await f.assume();await f.save({...own.payload,name:'Synthetic renamed depreciated asset',description:'Permitted ordinary description'},own.id);await f.assume();const generic=await f.catalogSave({asset_name:'Synthetic generic master edit'},own.id);assert.equal(Number(generic.asset_id),own.id);assert.equal(generic.asset_number,own.asset.asset_number);assert.equal(generic.description,'Permitted ordinary description');assert.deepEqual(await f.history(own.id),post.history);assert.deepEqual(await f.ledger(post.row.journal_id),post.ledger);await f.assume();await atomic(()=>f.catalogSave({purchase_cost:1201},own.id),'55000');
});

test('public deletion removes an own unused master and refuses an own depreciated master without erasing history',async t=>{
 await transaction(t);const used=await f.own();await posted(used);await f.assume();await atomic(()=>f.remove(used.id),'55000',/historial|depreciaci/i);const unused=await f.own();await f.assume();assert.equal(await f.remove(unused.id),true);assert.equal(await f.assetRow(unused.id),undefined);assert.equal((await f.history(used.id)).length,1);
});

test('read-only inspection and create-only operational posting stay independent of sequence maintenance permissions',async t=>{
 await transaction(t);const own=await f.own();await f.assume(1,3);assert.ok((await f.report({search:own.asset.asset_number})).rows.length);assert.ok((await f.detail(own.id)).asset);assert.ok((await f.preview('2026-10-31')).rows.some(row=>Number(row.id)===own.id));await atomic(()=>f.post(own.id));await f.assume(1,3);await atomic(()=>f.save(own.payload));await f.owner();const changed=await f.rows("update role_access_matrix set can_view=false,can_create=true where role_id=2 and resource_key='fixed-assets:asset-depreciations'returning role_id");assert.equal(changed.length,1);await f.assume(1,2);await rejected(()=>f.preview('2026-10-31'));await rejected(()=>f.value('select public.number_sequence_catalog()value'));await posted(own,[1,2]);
});

test('shared options retain the actual OR of eight view resources without borrowing another active role permission',async t=>{
 await transaction(t);const resources=['fixed-assets:asset-proposals','fixed-assets:asset-depreciations','fixed-assets:assets','fixed-assets:reports','fixed-assets:asset-categories','fixed-assets:asset-transfers','fixed-assets:asset-disposals','fixed-assets:asset-maintenances'];await f.owner();await f.db.query('update role_access_matrix set can_view=false where role_id=1 and resource_key=any($1::text[])',[resources]);await f.assume();await atomic(()=>f.options());await f.assume(1,3);assert.equal(Number((await f.options()).subsidiary.id),1);await f.owner();await f.db.exec("update role_access_matrix set can_view=true where role_id=1 and resource_key='fixed-assets:asset-categories'");await f.assume();assert.equal(Number((await f.options()).subsidiary.id),1);await atomic(()=>f.report());await f.assume();await atomic(()=>f.preview('2026-10-31'));
});

test('authorized company selection and native device session role and user checks protect the own asset boundary',async t=>{
 await transaction(t);const own=await f.own();await f.assume(1,1,2);assert.equal(Number((await f.options()).subsidiary.id),2);assert.equal((await f.report()).rows.some(row=>Number(row.id)===own.id),false);await atomic(()=>f.detail(own.id));await f.assume(1,1,2);await atomic(()=>f.post(own.id));
 const attempts=[()=>f.assume(1,1,1,2),async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");},async()=>{await f.assume();await f.db.exec('reset role;update sessions set revoked_at=now()where user_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_roles where user_id=1 and role_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');},async()=>{await f.assume();await f.db.exec('reset role;update users set is_active=false where user_id=1');}];for(const prepare of attempts){await f.owner();await f.db.exec('savepoint workflow_actor');await prepare();await atomic(()=>f.options());await f.db.exec('set role authenticated');await atomic(()=>f.post(own.id));await f.db.exec('rollback to workflow_actor;release workflow_actor');}
});

test('anonymous service raw numbering and private master or depreciation delegates retain their actual ACL closure',async t=>{
 await transaction(t);const own=await f.own();for(const role of['anon','service_role']){await f.owner();await f.db.query("select set_config('request.jwt.claims','{}',false)");await f.db.exec('set role '+role);await rejected(()=>f.options());await rejected(()=>f.detail(own.id));await rejected(()=>f.save(own.payload));await rejected(()=>f.post(own.id));}await f.assume();for(const sql of["select asset_master_private.save_fixed_asset('{}',null)","select asset_posting_private.run_fixed_asset_depreciation('2026-10-31','[]')","select public.run_fixed_asset_depreciation_before_disposal('2026-10-31','[]')","select public.next_manual_journal_number('Estándar',1)",'select public.next_transaction_number(1,1)'])await rejected(()=>f.db.query(sql));
});

test('an injected failure on the own new depreciation GL rolls back actual journal sequence and history work and permits a clean retry',async t=>{
 await transaction(t);const own=await f.own();await f.owner();
 await f.db.exec("create function isolated_own_depreciation_gl_failure()returns trigger language plpgsql as $$declare j public.journal;begin select journal_row.*into j from public.journal journal_row where journal_row.transaction_id=new.transaction_id;if j.memo='Depreciación '||tg_argv[0]||' · '||tg_argv[1]then if j.journal_number is null or j.subsidiary_id<>1 or j.currency_id<>1 or j.fiscal_period_id<>10 or new.account_id not in(tg_argv[2]::bigint,tg_argv[3]::bigint)or coalesce(new.debit_amount,0)+coalesce(new.credit_amount,0)<>100 or not exists(select 1 from number_sequences counter join public.\"transaction\" posting on posting.transaction_type_id=counter.transaction_type_id where posting.transaction_id=j.transaction_id and counter.current_number>0)then raise exception using errcode='P1789',message='Actual own depreciation GL and allocator route not reached';end if;raise exception using errcode='P1788',message='Synthetic own depreciation GL failure';end if;return new;end$$");
 const quote=value=>"'"+String(value).replaceAll("'","''")+"'";const args=[own.asset.asset_number,own.asset.asset_name,own.category.depreciation_expense_account_id,own.category.depreciation_account_id].map(quote).join(',');await f.db.exec('create trigger isolated_own_depreciation_gl_failure before insert on gl_impact for each row execute function isolated_own_depreciation_gl_failure('+args+')');
 await f.assume();await atomic(()=>f.post(own.id),'P1788',/Synthetic own depreciation GL failure/,/sync_journal_gl_impacts/);assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);await f.owner();await f.db.exec('drop trigger isolated_own_depreciation_gl_failure on gl_impact;drop function isolated_own_depreciation_gl_failure()');await f.preserved();await posted(own);
});

test('full rollback of own master depreciation and schedule reads restores all chosen relations and capabilities',async t=>{
 await f.owner();const baseline=await f.workflowSnapshot();let open=false;t.after(async()=>{if(open)await f.db.exec('rollback;reset role');await f.preserved();f.runtime.assertClean();});await f.db.exec('begin');open=true;const own=await f.own();await posted(own);const changed=await f.workflowSnapshot();assert.notDeepEqual(changed,baseline);await f.assume();const detail=await f.detail(own.id);assert.equal(detail.asset.hasDepreciations,true);assert.ok((await f.report({search:own.asset.asset_number})).rows.some(row=>Number(row.id)===own.id));assert.deepEqual(await f.workflowSnapshot(),changed);await f.db.exec('rollback;reset role');open=false;assert.deepEqual(await f.workflowSnapshot(),baseline);await f.preserved();assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

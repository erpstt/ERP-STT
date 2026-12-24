import assert from 'node:assert/strict';
import{test,before,after}from'node:test';
import{assertIsolatedTestArgs}from'./lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated opening fixed asset database tests accept no arguments.\n');process.exit(2);}
const{setupOpeningFixedAssetsDbIsolated,openingAssetLegacyFxCteContract}=await import('./fixtures/setup-opening-fixed-assets-db-isolated.mjs');
let f,legacyFx;
before(async()=>{legacyFx=await openingAssetLegacyFxCteContract();f=await setupOpeningFixedAssetsDbIsolated();});
after(async()=>{if(f)await f.close();});
async function transaction(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback');await f.owner();});}
async function rejected(run,expected='42501',actor=[1,1,1,1]){
 const before=await f.snapshot();await f.assume(...actor);await f.db.exec('savepoint expected_refusal');
 try{await assert.rejects(run,error=>typeof expected==='string'?error.code===expected:expected.test(error.message));}
 finally{await f.db.exec('rollback to expected_refusal;release expected_refusal');}
 assert.deepEqual(await f.snapshot(),before,'Refusal preserves assets, opening source, ledger, counters and configuration');
}
async function rejectedOwner(run,code='P0001'){
 const before=await f.snapshot();await f.db.exec('savepoint expected_owner_refusal');
 try{await assert.rejects(run,error=>error.code===code);}
 finally{await f.db.exec('rollback to expected_owner_refusal;release expected_owner_refusal');}
 assert.deepEqual(await f.snapshot(),before);
}
async function posted(payload=f.payload()){await f.assume();const preview=await f.validate(payload);assert.equal(preview.run.status,'VALIDATED');const post=await f.post(preview.run.id);assert.equal(post.run.status,'POSTED');return{preview,post,state:await f.stored(preview.run.id)};}
function balanced(state,total=1200,lineCount=3){
 assert.ok(state.journal);assert.equal(state.journal.journal_number,state.journal.tran_number);assert.equal(state.journal.journal_type,'APERTURA');assert.equal(state.lines.length,lineCount);
 assert.equal(Number(state.journal.total_debit),total);assert.equal(Number(state.journal.total_credit),total);assert.equal(state.gl.reduce((n,row)=>n+Number(row.debit),0),total);assert.equal(state.gl.reduce((n,row)=>n+Number(row.credit),0),total);assert.equal(state.proposals,0);
}
const units=value=>{const text=String(value),negative=text.startsWith('-'),[integer,fraction='']=(negative?text.slice(1):text).split('.');const n=BigInt(integer)*1000000n+BigInt((fraction+'000000').slice(0,6));return negative?-n:n;};

test('actual straight-line and SYD helpers respect consumed months, remaining balance and catch-up',async()=>{
 await f.owner();const row=(await f.rows("select fixed_asset_period_depreciation(1200,0,24,'Línea Recta',0,0)::text straight_value,fixed_asset_period_depreciation(1200,0,24,'Suma de los Dígitos de los Años',0,0)::text syd_initial,fixed_asset_period_depreciation(1200,0,24,'Suma de los Dígitos de los Años',12,800)::text syd_second,fixed_asset_period_depreciation(1200,0,24,'Suma de los Dígitos de los Años',12,0)::text syd_catchup"))[0];
 assert.equal(Number(row.straight_value),50);assert.equal(Number(row.syd_initial),66.666667);assert.equal(Number(row.syd_second),33.333333);assert.equal(Number(row.syd_catchup),100);
});

test('separate legacy FX aggregate contract preserves exact multiplication and selection filters without creating legacy assets under current guards',()=>{
 assert.equal(legacyFx.status,'PASS');assert.deepEqual(legacyFx.result.map(row=>Number(row.existing)),[472.5,52.5]);assert.match(legacyFx.fragmentSha256,/^[0-9a-f]{64}$/);assert.match(legacyFx.scope,/not full reconciliation/);
});

test('current native identity, A06, opening and depreciation wrappers, real numbering and actual GL bindings remain composed',async t=>{
 await transaction(t);t.diagnostic('OPENING_ASSET_ENGINE_EVIDENCE '+JSON.stringify({composition:f.composition,legacyFx}));
 assert.deepEqual(await f.glCatalogue(),f.glBefore);assert.equal(await f.value("select position('legacy:all'in prosrc)=0 value from pg_proc where oid='public.opening_balance_options_before_opening_pending()'::regprocedure"),true);
 for(const signature of ['public.opening_fixed_asset_create(bigint,bigint)','public.opening_fixed_asset_stage(bigint,jsonb)','public.next_manual_journal_number(text,bigint)','public.run_fixed_asset_depreciation_before_disposal(date,jsonb)'])assert.equal(await f.value("select has_function_privilege('authenticated',$1,'execute')value",[signature]),false,signature);
 assert.equal(await f.value("select has_function_privilege('authenticated','public.run_fixed_asset_depreciation(date,jsonb)','execute')value"),true);assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
 for(const role of ['anon','service_role'])assert.equal(await f.value("select has_function_privilege($1,'public.opening_balance_post(bigint)','execute')value",[role]),false);
});

test('actual matching reconciliation posts one balanced opening and legitimate foreign-currency GL snapshots without extra proposals',async t=>{
 await transaction(t);const p=f.payload();p.rows.push(...f.fxRows());const result=await posted(p);balanced(result.state,1225,5);
 assert.equal(result.preview.assetSummary.balanced,true);assert.ok(result.preview.assetReconciliation.every(row=>Math.abs(Number(row.difference))<=0.005));assert.equal(result.post.assetsCreated,1);assert.equal(result.post.assetsOnly,false);
 const foreign=result.state.lines.filter(line=>line.original_currency_id===2);assert.equal(foreign.length,2);assert.ok(foreign.every(line=>Number(line.historical_exchange_rate)===2.5));assert.equal(foreign.reduce((n,line)=>n+Number(line.debit_fx),0),10);assert.equal(foreign.reduce((n,line)=>n+Number(line.credit_fx),0),10);
});

test('a natural cost mismatch is reported and refuses posting without creating an asset',async t=>{
 await transaction(t);await f.assume();const p=f.payload({rows:f.ledgerRows('1201','120')});const preview=await f.validate(p);assert.equal(preview.assetSummary.balanced,false);assert.ok(preview.assetReconciliation.some(row=>Math.abs(Number(row.difference))>.005));
 await rejected(()=>f.post(preview.run.id),/no coincide|conciliación/i);assert.equal((await f.stored(preview.run.id)).assets.length,0);
});

test('AUTO creation preserves category snapshots and one historical depreciation row without a GL link',async t=>{
 await transaction(t);const {state}=await posted();assert.equal(state.assets.length,1);const asset=state.assets[0];assert.match(asset.asset_number,/^ACT-\d{6}$/);assert.equal(asset.is_opening_balance,true);assert.equal(asset.currency_id,1);assert.equal(Number(asset.exchange_rate),1);
 assert.equal(state.staged[0].created_asset_id,asset.asset_id);assert.equal(state.staged[0].asset_number,asset.asset_number);assert.equal(state.staged[0].category_useful_life_months,12);assert.equal(state.staged[0].category_depreciation_method,'Línea Recta');
 assert.equal(state.history.length,1);assert.equal(state.history[0].is_opening_balance,true);assert.equal(Number(state.history[0].depreciation_amount),120);assert.equal(state.history[0].depreciated_months,1);assert.equal(state.history[0].gl_impact_id,null);
});

test('opening asset financial values and deletion stay locked while descriptive edits remain possible',async t=>{
 await transaction(t);const {state}=await posted();const id=state.assets[0].asset_id;await f.owner();await f.db.query("update asset set description='Synthetic descriptive edit'where asset_id=$1",[id]);assert.equal(await f.value('select description value from asset where asset_id=$1',[id]),'Synthetic descriptive edit');
 await rejectedOwner(()=>f.db.query('update asset set purchase_cost=purchase_cost+1 where asset_id=$1',[id]));await rejectedOwner(()=>f.db.query('delete from asset where asset_id=$1',[id]));
});

test('historical opening depreciation cannot be edited or deleted outside its trusted flow',async t=>{
 await transaction(t);const {state}=await posted();const id=state.history[0].depreciation_id;
 await rejectedOwner(()=>f.db.query('update asset_depreciation set depreciation_amount=1 where depreciation_id=$1',[id]));await rejectedOwner(()=>f.db.query('delete from asset_depreciation where depreciation_id=$1',[id]));
});

test('posted opening journal, lines, GL and original transaction refuse direct owner mutations atomically',async t=>{
 await transaction(t);const {state}=await posted();
 for(const[sql,id]of[
  ["update journal set memo=memo||' changed'where journal_id=$1",state.journal.journal_id],
  ['delete from journal_line where journal_id=$1',state.journal.journal_id],
  ['delete from gl_impact where transaction_id=$1',state.journal.transaction_id],
  ["update public.\"transaction\"set tran_number=tran_number||'-CHANGED'where transaction_id=$1",state.journal.transaction_id],
  ['delete from public."transaction"where transaction_id=$1',state.journal.transaction_id]
 ])await rejectedOwner(()=>f.db.query(sql,[id]));
});

test('a role with the genuine reversal permission still must use the opening reversal process',async t=>{
 await transaction(t);const {state}=await posted();assert.equal(await f.value("select count(*)::int value from role_permissions rp join permissions p using(permission_id)where rp.role_id=1 and p.code='accounting:journal:reverse'"),1);
 await rejected(()=>f.value('select public.reverse_journal_entry($1)value',[state.journal.journal_id]),'55000');
});

test('native device, active read-only role, changed company and revoked membership refuse before source or financial mutation',async t=>{
 await transaction(t);await f.assume();const draft=await f.validate(f.payload());
 await rejected(()=>f.validate(f.payload()),'42501',[1,1,1,2]);
 await rejected(()=>f.validate(f.payload()),'42501',[1,3,1,1]);
 await rejected(()=>f.post(draft.run.id),'42501',[1,1,2,1]);
 await f.owner();await f.db.exec('savepoint revoked_scope;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');await rejected(()=>f.post(draft.run.id));await f.owner();await f.db.exec('rollback to revoked_scope;release revoked_scope');
});

test('closing the original fiscal period after staging blocks actual posting without partial rows',async t=>{
 await transaction(t);await f.assume();const draft=await f.validate(f.payload());await f.owner();await f.db.exec('update fiscal_periods set gl_closed=true where fiscal_period_id=10');await rejected(()=>f.post(draft.run.id),'55000');
});

test('changed account availability blocks a staged asset without changing the frozen category or creating its card',async t=>{
 await transaction(t);await f.assume();const draft=await f.validate(f.payload());const staged=(await f.stored(draft.run.id)).staged;await f.owner();await f.db.exec('update account_subsidiaries set is_active=false where account_id=201 and subsidiary_id=1');await rejected(()=>f.post(draft.run.id),'55000');
 const after=await f.stored(draft.run.id);assert.deepEqual(after.staged,staged);assert.equal(after.assets.length,0);
});

test('non-finite values, a mismatched book value and malformed auxiliary arrays fail atomically',async t=>{
 await transaction(t);
 await rejected(()=>f.validate(f.payload({assets:[f.assetPayload({cost:'NaN'})]})),'22023');
 await rejected(()=>f.validate(f.payload({assets:[f.assetPayload({bookValue:'1000'})]})),/valor.*libros|costo.*depreciación|libro/i);
 await rejected(()=>f.validate(f.payload({assets:'invalid'})),'22023');
});

test('an opening with PPE amounts and no asset auxiliary cannot be posted to manufacture a retrofit precondition',async t=>{
 await transaction(t);await f.assume();const draft=await f.validate(f.payload({assets:[]}));assert.equal(draft.assetSummary.balanced,false);
 await rejected(()=>f.post(draft.run.id),/no coincide|conciliación/i);const state=await f.stored(draft.run.id);assert.equal(state.assets.length,0);assert.equal(state.journal,undefined);assert.equal(state.run.status,'VALIDATED');
 // A historical assetsOnly positive is not inferred from this current refusal.
});

test('reposting a complete opening is idempotent and a duplicate auxiliary cannot create another card or journal',async t=>{
 await transaction(t);const first=await posted();const before=await f.snapshot();await f.assume();const again=await f.post(first.preview.run.id);assert.equal(again.run.journal_id,first.state.journal.journal_id);assert.deepEqual(await f.snapshot(),before);
 await rejected(()=>f.validate(f.payload({rows:[]})),/auxiliar.*ya.*carg|auxiliar.*cargado|ya fue cargado/i);assert.deepEqual(await f.snapshot(),before);
});

test('a current reversal preserves original book and currency amounts, source date and retained asset history',async t=>{
 await transaction(t);const first=await posted();const original=first.state;await f.assume();const result=await f.reverse(first.preview.run.id);assert.equal(result.run.status,'REVERSED');assert.match(result.number,/^REV-ASI-APERTURA-/);
 await f.owner();const reversal=(await f.rows('select journal_date::text,fiscal_period_id,reversed_from_journal_id,transaction_id from journal where journal_id=$1',[result.reversalJournalId]))[0];assert.equal(reversal.journal_date,'2026-09-30');assert.equal(reversal.fiscal_period_id,10);assert.equal(reversal.reversed_from_journal_id,original.journal.journal_id);
 const rows=await f.rows('select accounting_book_id,account_id,original_currency_id,sum(debit_amount)::text debit,sum(credit_amount)::text credit,sum(debit_fx)::text debit_fx,sum(credit_fx)::text credit_fx from gl_impact where transaction_id=$1 group by accounting_book_id,account_id,original_currency_id order by accounting_book_id,account_id,original_currency_id',[reversal.transaction_id]);
 const map=row=>({book:row.accounting_book_id,account:row.account_id,currency:row.original_currency_id,debit:units(row.debit),credit:units(row.credit),debitFx:units(row.debit_fx),creditFx:units(row.credit_fx)});
 assert.deepEqual(rows.map(map),original.gl.map(row=>map({...row,debit:row.credit,credit:row.debit,debit_fx:row.credit_fx,credit_fx:row.debit_fx})));
 const after=await f.stored(first.preview.run.id);assert.equal(after.assets[0].asset_id,original.assets[0].asset_id);assert.equal(after.assets[0].status,'INACTIVO');assert.ok(after.assets[0].opening_reversed_at);assert.equal(after.history.length,1);assert.equal(Number(after.history[0].depreciation_amount),120);
 await f.assume();const detail=await f.value('select fixed_asset_detail($1)value',[after.assets[0].asset_id]);assert.equal(Number(detail.asset.id),after.assets[0].asset_id);const report=await f.value("select fixed_asset_report('{}'::jsonb)value");assert.equal(report.rows.some(row=>Number(row.id)===after.assets[0].asset_id),false);
});

test('preexisting eligible cards reconcile with staged values but prevent reversal without shifting or deleting their history',async t=>{
 await transaction(t);const p=f.payload({openingDate:'2026-10-15',rows:f.ledgerRows('4800','120')});const result=await posted(p);balanced(result.state,4800,3);
 const cost=result.preview.assetReconciliation.find(row=>Number(row.accountId)===201&&row.type.startsWith('Costo'));assert.ok(cost);assert.equal(Number(cost.existing),3600);assert.equal(Number(cost.staged),1200);assert.equal(Number(cost.difference),0);
 await rejected(()=>f.reverse(result.preview.run.id),/preexistentes|conciliación.*existentes/i);assert.equal((await f.stored(result.preview.run.id)).run.status,'POSTED');
});

test('reopening the same date keeps reversed history and uses distinct opening journal and AUTO asset numbers',async t=>{
 await transaction(t);const first=await posted();await f.assume();await f.reverse(first.preview.run.id);const second=await posted();
 assert.notEqual(second.preview.run.id,first.preview.run.id);assert.notEqual(second.state.journal.journal_number,first.state.journal.journal_number);assert.match(second.state.journal.journal_number,/^ASI-APERTURA-1-20260930(?:-\d+)?$/);assert.notEqual(second.state.assets[0].asset_number,first.state.assets[0].asset_number);
 const original=await f.stored(first.preview.run.id);assert.equal(original.run.status,'REVERSED');assert.equal(original.assets.length,1);assert.ok(original.assets[0].opening_reversed_at);balanced(second.state);
});

test('the current depreciation runner ignores opening-history processing flags and posts one regular period through the real allocator and GL',async t=>{
 await transaction(t);const first=await posted();const id=first.state.assets[0].asset_id;await f.assume();const preview=await f.depreciationPreview('2026-10-31');const row=preview.rows.find(row=>Number(row.id)===id);
 assert.ok(row);assert.equal(row.processed,false);assert.equal(Number(row.monthsConsumed),1);const result=await f.depreciate('2026-10-31',[id]);assert.equal(Number(result.processed),1);assert.equal(Number(result.cutCompleted),0);
 await f.owner();const depreciation=await f.rows('select *from asset_depreciation where asset_id=$1 order by is_opening_balance desc',[id]);assert.equal(depreciation.length,2);assert.equal(depreciation.filter(row=>row.is_opening_balance).length,1);const regular=depreciation.find(row=>!row.is_opening_balance);assert.ok(regular);assert.equal(regular.fiscal_period_id,10);assert.equal(regular.depreciated_months,1);assert.equal(Number(regular.depreciation_amount),98.181818);assert.ok(regular.gl_impact_id);
 const postedGl=(await f.rows('select j.journal_number,sum(g.debit_amount)::text debit,sum(g.credit_amount)::text credit from gl_impact anchor join journal j on j.transaction_id=anchor.transaction_id join gl_impact g on g.transaction_id=j.transaction_id where anchor.gl_impact_id=$1 group by j.journal_number',[regular.gl_impact_id]))[0];
 assert.match(postedGl.journal_number,/^ASI_DIA-/);assert.equal(Number(postedGl.debit),98.181818);assert.equal(Number(postedGl.credit),98.181818);assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

test('rolling back actual opening and depreciation writes restores sources, asset history, GL and transactional counters',async t=>{
 await transaction(t);const before=await f.snapshot();await f.assume();await f.db.exec('savepoint actual_asset_work');const draft=await f.validate(f.payload());await f.post(draft.run.id);const asset=(await f.stored(draft.run.id)).assets[0];await f.assume();await f.depreciate('2026-10-31',[asset.asset_id]);
 assert.notDeepEqual(await f.snapshot(),before);await f.db.exec('rollback to actual_asset_work;release actual_asset_work');assert.deepEqual(await f.snapshot(),before);
});

test('an actual GL failure rolls back opening source and asset creation and permits a clean retry',async t=>{
 await transaction(t);await f.assume();const draft=await f.validate(f.payload());await f.owner();await f.db.exec("create function synthetic_opening_asset_gl_failure()returns trigger language plpgsql as $$begin raise exception'SYNTHETIC_OPENING_ASSET_GL_FAILURE';end$$;create trigger synthetic_opening_asset_gl_failure before insert on gl_impact for each row execute function synthetic_opening_asset_gl_failure()");
 await rejected(()=>f.post(draft.run.id),'P0001');await f.owner();await f.db.exec('drop trigger synthetic_opening_asset_gl_failure on gl_impact;drop function synthetic_opening_asset_gl_failure()');await f.assume();const retry=await f.post(draft.run.id);assert.equal(retry.run.status,'POSTED');const state=await f.stored(draft.run.id);assert.equal(state.assets.length,1);balanced(state);
});

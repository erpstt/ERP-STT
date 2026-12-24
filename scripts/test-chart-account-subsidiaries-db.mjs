import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated chart account subsidiary tests accept no arguments.\n');process.exit(2);}
const {setupChartAccountSubsidiariesIsolated}=await import('./fixtures/setup-chart-account-subsidiaries-isolated.mjs');
let f;
before(async()=>{f=await setupChartAccountSubsidiariesIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('rollback;reset role'));await f.assume();}
async function rejected(run,code='42501'){
 await f.db.exec('savepoint expected_rejection');
 try{await assert.rejects(run,error=>{assert.equal(error.code,code);return true;});}
 finally{await f.db.exec('rollback to expected_rejection;release expected_rejection');}
}
async function atomicDenial(run,code='42501'){
 const before=await f.state();await f.assume();await rejected(run,code);assert.deepEqual(await f.state(),before);
}
const links=rows=>rows.map(row=>row.subsidiary_id);
const readAccount=async id=>(await f.catalog()).find(row=>row.account_id===id);

test('current chart RPCs numbering native identity and A06 remain protected while actual scope triggers preserve stored history',async t=>{
 await tx(t);assert.ok(f.protectedFunctions.length>20);assert.ok(f.protectedTriggers.length>5);
 assert.equal(await f.value("select count(*)::int value from role_access_matrix where resource_key='legacy:all'"),0);
 assert.equal(await f.value("select position('legacy:all'in prosrc)=0 value from pg_proc where oid='public.security_assert_role_access(text,text)'::regprocedure"),true);
 const account=await readAccount(3501);assert.equal(account.pending_fx_revaluation,true);assert.equal(account.pending_fx_revaluation_override,null);assert.deepEqual(account.subsidiary_ids,[1]);
 await f.owner();assert.equal(await f.value("select(snapshot->0->>'signedAdjustment')::int value from fx_revaluation_runs where run_id=9001"),100);
 assert.deepEqual(await f.state(f.historyTables),f.historyBefore);
});

test('an active global administrator with one user company may manage and read selected links in another synthetic company',async t=>{
 await tx(t);await f.owner();
 assert.equal(await f.value('select count(*)::int value from user_subsidiaries where user_id=3'),1);await f.assume(3,1,1);
 const initial=await f.catalog();assert.ok(Array.isArray(initial));assert.ok(initial.length>=7);
 assert.deepEqual(await f.assign(3501,[2]),[2]);const account=await readAccount(3501);assert.deepEqual(account.subsidiary_ids,[2]);
 assert.deepEqual(links(await f.assignments(3501)),[2]);assert.deepEqual(await f.state(f.historyTables),f.historyBefore);
});

test('a native non-administrator reads the global account list with only assigned user-company links and cannot save',async t=>{
 await tx(t);await f.owner();await f.db.exec('delete from user_subsidiaries where user_id=1 and subsidiary_id=2');
 const count=await f.value('select count(*)::int value from chart_accounts');await f.assume(1,3,1);
 const catalog=await f.catalog();assert.equal(catalog.length,count);assert.ok(catalog.every(account=>account.subsidiary_ids.every(id=>id===1)));assert.deepEqual((await readAccount(3501)).subsidiary_ids,[1]);
 const raw=(await f.db.query('select subsidiary_id from account_subsidiaries')).rows;assert.ok(raw.length>0);assert.ok(raw.every(row=>row.subsidiary_id===1));
 await rejected(()=>f.assign(3501,[1]));await rejected(()=>f.save());
});

test('creation uses real account numbering and saves exact sorted unique non-null scope with no unselected inactive links',async t=>{
 await tx(t);const created=await f.save(null,{account_name:'Synthetic exact selected account',pending_fx_revaluation_override:false},[2,1,2,null]);
 assert.ok(created.account_id>=4000);assert.match(created.account_number,/^125[0-9]+$/);assert.deepEqual(created.subsidiary_ids,[1,2]);assert.equal(created.pending_fx_revaluation_override,false);assert.equal(created.pending_fx_revaluation,false);
 const rows=await f.assignments(created.account_id);assert.deepEqual(links(rows),[1,2]);assert.ok(rows.every(row=>row.is_active));
 assert.deepEqual(await f.state(f.historyTables),f.historyBefore);
});

test('an assignment or minimal catalog edit preserves existing accounting flags including the current FX override',async t=>{
 await tx(t);const source=await f.save(3501,{full_ifrs_only:true,cash_flow_activity:'OPERACION',pending_fx_revaluation_override:false});
 await f.assign(3501,[1,2]);
 const saved=await f.value('select public.save_chart_account_catalog($1,$2::jsonb,$3::bigint[])value',[3501,{account_group_id:8501,account_name:'Synthetic minimal catalog edit',accepts_entries:true},[2]]);
 for(const field of['nature','financial_statement','category','full_ifrs_only','pending_fx_revaluation','pending_fx_revaluation_override','cash_flow_activity'])assert.deepEqual(saved[field],source[field],field);
 assert.deepEqual(saved.subsidiary_ids,[2]);assert.deepEqual(await f.state(f.historyTables),f.historyBefore);
});

test('repeated selected-scope RPCs retain exact physical absence without reconstructing the historical full matrix',async t=>{
 await tx(t);for(let repeat=0;repeat<3;repeat++){await f.assume();assert.deepEqual(await f.assign(3501,[2]),[2]);const rows=await f.assignments(3501);assert.deepEqual(rows,[{subsidiary_id:2,is_active:true}]);}
 await f.assume();assert.deepEqual(await f.assign(3501,[1]),[1]);assert.deepEqual(await f.assignments(3501),[{subsidiary_id:1,is_active:true}]);
});


test('invalid empty missing or unknown selection and master input reject atomically without account assignment audit or history residue',async t=>{
 await tx(t);
 for(const selected of[null,[],[null,null]]){
  await atomicDenial(()=>f.assign(3501,selected),'23514');
  await atomicDenial(()=>f.save(null,{account_name:'Synthetic must not persist'},selected),'23514');
 }
 await atomicDenial(()=>f.assign(3501,[999999]),'42501');
 await atomicDenial(()=>f.save(3501,{account_name:'Synthetic forbidden partial edit'},[999999]),'23503');
 await atomicDenial(()=>f.assign(999999,[1]),'P0002');
 await atomicDenial(()=>f.save(999999,{},[1]),'P0002');
 await atomicDenial(()=>f.save(null,{account_name:'   '},[1]),'23514');
 await atomicDenial(()=>f.save(null,{account_group_id:999999},[1]),'23503');
 await atomicDenial(()=>f.save(null,{accepts_entries:false},[1]),'23514');
});

test('a deliberate failure after real account numbering and a subsidiary insert rolls back account links and actual audit rows',async t=>{
 await tx(t);await f.owner();
 await f.db.exec("create function isolated_chart_assignment_failure()returns trigger language plpgsql as $$begin if new.account_id>=4000 then if not exists(select 1 from chart_accounts where account_id=new.account_id and account_number~'^125[0-9]+$')or not exists(select 1 from account_subsidiaries where account_id=new.account_id and subsidiary_id=new.subsidiary_id)then raise exception using errcode='P1767',message='Synthetic numbered account and link not reached';end if;raise exception using errcode='P1766',message='Synthetic late chart assignment failure';end if;return new;end$$;create trigger zzzzzz_chart_assignment_failure after insert on account_subsidiaries for each row execute function isolated_chart_assignment_failure()");
 await atomicDenial(()=>f.save(null,{account_name:'Synthetic late rollback'},[1,2]),'P1766');
 await f.db.exec('drop trigger zzzzzz_chart_assignment_failure on account_subsidiaries;drop function isolated_chart_assignment_failure()');
 await f.assume();const saved=await f.save(null,{account_name:'Synthetic after fault removal'},[1]);assert.match(saved.account_number,/^125[0-9]+$/);assert.deepEqual(saved.subsidiary_ids,[1]);
});

test('native Auth identity session device user and active role revocation cannot borrow administrator rights',async t=>{
 await tx(t);
 const attempts=[
  {catalog:true,prepare:()=>f.assume(1,1,1,2)},
  {catalog:true,prepare:async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");}},
  {catalog:true,prepare:async()=>{await f.assume();await f.db.exec('reset role;update sessions set revoked_at=now()where user_id=1;set role authenticated');}},
  {catalog:true,prepare:async()=>{await f.assume();await f.db.exec('reset role;delete from auth.sessions where user_id=(select auth_user_id from users where user_id=1);set role authenticated');}},
  {catalog:true,prepare:async()=>{await f.assume();await f.db.exec('reset role;update users set is_active=false where user_id=1;set role authenticated');}},
  {catalog:false,prepare:async()=>{await f.assume();await f.db.exec('reset role;delete from user_roles where user_id=1 and role_id=1;set role authenticated');}},
  {catalog:false,prepare:()=>f.assume(1,3,1)},
  {catalog:false,prepare:()=>f.assume(2,1,1)}
 ];
 for(const attempt of attempts){
  await f.owner();await f.db.exec('savepoint actor_attempt');await attempt.prepare();
  const before=await f.state();await f.db.exec('set role authenticated');
  if(attempt.catalog)await rejected(()=>f.catalog());
  await rejected(()=>f.assign(3501,[2]));await rejected(()=>f.save());
  assert.deepEqual(await f.state(),before);await f.db.exec('rollback to actor_attempt;release actor_attempt');
 }
});

test('exposed SQL roles need a native administrator and raw assignment writes remain filtered even for that administrator',async t=>{
 await tx(t);
 for(const role of['anon','service_role']){
  await f.assumeSqlRole(role);await rejected(()=>f.catalog());await rejected(()=>f.assign(3501,[1]));await rejected(()=>f.save());
 }
 await f.assume(1,3);let result=await f.db.query('update chart_accounts set account_name=account_name where account_id=3501 returning account_id');assert.equal(result.rows.length,0);
 result=await f.db.query('update account_subsidiaries set is_active=is_active where account_id=3501 returning account_id');assert.equal(result.rows.length,0);
 await f.assume();result=await f.db.query('update account_subsidiaries set is_active=is_active where account_id=3501 returning account_id');assert.equal(result.rows.length,0);
 await rejected(()=>f.db.query('select public.account_enabled_for_subsidiary(3501,1)'));
 await rejected(()=>f.db.query('select public.reversal_source_has_account(1,3501,1)'));
 const policies=(await f.db.query("select policyname,cmd from pg_policies where schemaname='public'and tablename='account_subsidiaries'order by policyname")).rows;
 assert.deepEqual(policies,[{policyname:'account_subsidiaries_select',cmd:'SELECT'}]);
});


test('actual journal-line scope triggers permit enabled accounts and reject new inserts and updates after physical unassignment',async t=>{
 await tx(t);const jid=await f.journal();const existingLine=await f.line(jid,3502);
 await f.assume();await f.assign(3501,[2]);await f.owner();
 assert.equal(await f.value('select public.account_enabled_for_subsidiary(3501,1)value'),false);assert.equal(await f.value('select public.account_enabled_for_subsidiary(3502,1)value'),true);
 const before=await f.state();await rejected(()=>f.line(jid,3501),'23514');
 await rejected(()=>f.db.query('update journal_line set account_id=3501 where journal_line_id=$1',[existingLine]),'23514');
 assert.deepEqual(await f.state(),before);
});

test('actual GL scope rejects unassigned inactive and summary accounts while the master constraint rejects non-posting accounts',async t=>{
 await tx(t);const tid=await f.transaction('SYN-CHART-GL');const existingImpact=await f.impact(tid,3502);
 await f.assume();await f.assign(3501,[2]);await f.owner();let before=await f.state();
 await rejected(()=>f.impact(tid,3501),'23514');await rejected(()=>f.db.query('update gl_impact set account_id=3501 where gl_impact_id=$1',[existingImpact]),'23514');assert.deepEqual(await f.state(),before);
 for(const[field,blocked,restored]of[['is_inactive',true,false],['is_summary',true,false]]){
  await f.db.query('update chart_accounts set '+field+'=$1 where account_id=3502',[blocked]);before=await f.state();
  await rejected(()=>f.impact(tid,3502),'23514');assert.deepEqual(await f.state(),before);
  await f.db.query('update chart_accounts set '+field+'=$1 where account_id=3502',[restored]);
 }
 const beforeMaster=await f.state();await rejected(()=>f.db.query('update chart_accounts set accepts_entries=false where account_id=3502'),'23514');assert.deepEqual(await f.state(),beforeMaster);
});

test('the journal-line tax-account guard checks real debit and credit tax counterpart assignments',async t=>{
 await tx(t);const jid=await f.journal({number:'SYN-CHART-TAX'});assert.ok(await f.line(jid,3502,{tax:8601,rate:13}));
 await f.assume();await f.assign(3501,[2]);await f.owner();
 await f.db.exec('update tax_types set asset_account_id=3501 where tax_type_id=8601');let before=await f.state();
 await rejected(()=>f.line(jid,3502,{tax:8601,rate:13}),'23514');assert.deepEqual(await f.state(),before);
 await f.db.exec('update tax_types set asset_account_id=3502,liability_account_id=3501 where tax_type_id=8601');before=await f.state();
 await rejected(()=>f.line(jid,3502,{debit:0,credit:1,tax:8601,rate:13}),'23514');assert.deepEqual(await f.state(),before);
});

test('only linked same-company reversals may use unassigned original line or GL accounts; unrelated self and foreign links reject',async t=>{
 await tx(t);const originalTid=await f.transaction('SYN-CHART-ORIGINAL'),original=await f.journal({number:'SYN-CHART-ORIGINAL',transaction:originalTid});
 await f.line(original,3501);await f.impact(originalTid,3502);
 const reverseTid=await f.transaction('SYN-CHART-REVERSE'),reversal=await f.journal({number:'SYN-CHART-REVERSE',transaction:reverseTid,reversedFrom:original});
 const self=await f.journal({number:'SYN-CHART-SELF'});await f.line(self,3501);await f.db.query('update journal set reversed_from_journal_id=journal_id where journal_id=$1',[self]);
 const unlinked=await f.journal({number:'SYN-CHART-UNLINKED'});
 const foreign=await f.journal({number:'SYN-CHART-FOREIGN',company:2,reversedFrom:original});
 await f.assume();for(const id of[3501,3502,3503])await f.assign(id,[3]);await f.owner();
 assert.equal(await f.value('select public.account_enabled_for_subsidiary(3501,1)value'),false);
 assert.ok(await f.line(reversal,3501));assert.ok(await f.line(reversal,3502));
 assert.ok(await f.impact(reverseTid,3501));assert.ok(await f.impact(reverseTid,3502));
 const before=await f.state();await rejected(()=>f.line(reversal,3503),'23514');await rejected(()=>f.impact(reverseTid,3503),'23514');
 for(const jid of[self,unlinked,foreign])await rejected(()=>f.line(jid,3501),'23514');
 assert.deepEqual(await f.state(),before);
});

test('an explicit full rollback restores chosen master assignment audit and stored-history relation snapshots',async t=>{
 await f.owner();const before=await f.state();let open=false;
 t.after(async()=>{if(open)await f.db.exec('rollback;reset role');});
 await f.db.exec('begin');open=true;await f.assume();await f.save(null,{account_name:'Synthetic full rollback',pending_fx_revaluation_override:false},[1,2]);await f.assign(3501,[2]);
 assert.notDeepEqual(await f.state(),before);await f.db.exec('rollback');open=false;assert.deepEqual(await f.state(),before);
});

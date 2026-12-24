import assert from'node:assert/strict';
import{test,before,after}from'node:test';
import{assertIsolatedTestArgs}from'./lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated bank deposit rollback tests accept no arguments.\n');process.exit(2);}
const{setupBankDepositRollbackIsolated}=await import('./fixtures/setup-bank-deposit-rollback-isolated.mjs');
let f;before(async()=>{f=await setupBankDepositRollbackIsolated();});after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('rollback;reset role'));}
async function denied(sql,args=[],code='42501'){await f.db.exec('savepoint denied');try{await assert.rejects(f.db.query(sql,args),error=>error.code===code);}finally{await f.db.exec('rollback to savepoint denied;release savepoint denied');}}
const saveSql='select public.save_bank_deposit($1::jsonb)value';
async function unchangedDenial(payload,code='42501'){
 const before=await f.snapshot();await f.assume();await denied(saveSql,[payload],code);assert.deepEqual(await f.snapshot(),before);
}
test('protected deposit writer uses the real allocator and posts bank transaction journal and balanced GL',async t=>{
 await tx(t);assert.ok(f.protectedFingerprint.length>10);await f.assume();const saved=await f.save(),posted=await f.posted(saved.depositId);
 assert.equal(posted.deposit_number,'DEP_BAN-00000001');assert.equal(posted.tran_number,posted.deposit_number);assert.equal(posted.journal_number,posted.deposit_number);assert.equal(posted.total,'100.000000');assert.equal(posted.balance,'1100');assert.equal(posted.lines,1);assert.equal(posted.debit,posted.credit);assert.equal(Number(posted.debit),100);assert.equal(posted.bank_movements,1);assert.equal(await f.counter(),'1');
});

test('an explicit full ROLLBACK restores complete chosen deposit accounting bank and sequence snapshots',async t=>{
 await f.owner();const before=await f.snapshot();let open=false;t.after(async()=>{if(open)await f.db.exec('rollback;reset role');});
 await f.db.exec('begin');open=true;await f.assume();const saved=await f.save();assert.equal((await f.posted(saved.depositId)).balance,'1100');assert.notDeepEqual(await f.snapshot(),before);
 await f.db.exec('rollback');open=false;assert.deepEqual(await f.snapshot(),before);assert.equal(await f.counter(),'0');assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

test('multiple six-decimal lines produce exact aggregate bank deposit and balanced ledger totals',async t=>{
 await tx(t);const payload=f.payload();payload.lines=[{...payload.lines[0],amount:'12.123456'},{...payload.lines[0],amount:'7.000001'}];await f.assume();const saved=await f.save(payload),posted=await f.posted(saved.depositId);
 assert.equal(posted.total,'19.123457');assert.equal(posted.balance,'1019.123457');assert.equal(posted.lines,2);assert.equal(posted.debit,posted.credit);assert.equal(Number(posted.debit),19.123457);assert.equal(posted.bank_movements,1);assert.equal(await f.counter(),'1');
});

test('invalid amounts precision and functional-currency rates fail before reserving or posting',async t=>{
 await tx(t);
 for(const amount of[0,-1,'NaN','Infinity','1.0000001']){const payload=f.payload();payload.lines[0].amount=amount;await unchangedDenial(payload,'22023');}
 for(const rate of[0,-1,'NaN','Infinity',2,'1.00000000001'])await unchangedDenial({...f.payload(),exchange_rate:rate},'22023');
 await unchangedDenial({...f.payload(),lines:[]},'22023');
});

test('foreign banks currencies accounts and locations are rejected with the full chosen snapshot unchanged',async t=>{
 await tx(t);
 for(const patch of[{bank_account_id:3},{currency_id:2},{location_id:851}])await unchangedDenial({...f.payload(),...patch});
 const payload=f.payload();payload.lines[0].account_id=104;await unchangedDenial(payload);
});

test('explicit shared-location membership allows posting and its revocation blocks the next deposit',async t=>{
 await tx(t);await f.assume();const saved=await f.save({...f.payload(),location_id:850});assert.equal((await f.posted(saved.depositId)).deposit_number,'DEP_BAN-00000001');
 assert.equal(await f.value('select location_id::int value from bank_deposit where deposit_id=$1',[saved.depositId]),850);
 await f.db.exec('delete from location_subsidiaries where location_id=850 and subsidiary_id=1');await unchangedDenial({...f.payload(),location_id:850});
});

test('closed inactive foreign and date-mismatched periods reject before any operation state changes',async t=>{
 await tx(t);for(const field of['is_closed','gl_closed','is_inactive']){
  await f.owner();await f.db.exec('update fiscal_periods set '+field+'=true where fiscal_period_id=10');await unchangedDenial(f.payload(),'55000');await f.db.exec('update fiscal_periods set '+field+'=false where fiscal_period_id=10');
 }
 await unchangedDenial({...f.payload(),deposit_date:'2027-02-01'},'55000');await unchangedDenial({...f.payload(),fiscal_period_id:5},'55000');
});

test('native identity session device active role and company revocation deny atomically',async t=>{
 await tx(t);const before=await f.snapshot();const attempts=[
  async()=>f.assume(1,1,1,2),
  async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");},
  async()=>{await f.assume();await f.db.exec('reset role;update sessions set revoked_at=now()where user_id=1;set role authenticated');},
  async()=>{await f.assume();await f.db.exec('reset role;delete from user_roles where user_id=1 and role_id=1;set role authenticated');},
  async()=>{await f.assume();await f.db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1;set role authenticated');},
  async()=>f.assume(1,1,2),
  async()=>{await f.assume();await f.db.exec('reset role;update users set is_active=false where user_id=1;set role authenticated');}
 ];
 for(const prepare of attempts){await f.owner();await f.db.exec('savepoint actor');await prepare();await denied(saveSql,[f.payload()]);await f.owner();await f.db.exec('rollback to actor;release actor');assert.deepEqual(await f.snapshot(),before);}
});

test('active read-only and revoked creation permissions cannot borrow rights from another assigned role',async t=>{
 await tx(t);await f.assume(1,3);const options=await f.value('select public.bank_deposit_options()value');assert.ok(options.accounts.length>0);await denied(saveSql,[f.payload()]);
 await f.owner();await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='banking:bank-deposits'");await unchangedDenial(f.payload());
 await f.assume(1,2);const saved=await f.save();assert.equal((await f.posted(saved.depositId)).deposit_number,'DEP_BAN-00000001');
});

test('exposed roles cannot bypass public authorization through private engines generators or raw deposit DML',async t=>{
 await tx(t);const before=await f.snapshot();
 for(const role of['anon','authenticated','service_role']){
  await f.assume();await f.db.exec('reset role;set role '+role);
  if(role!=='authenticated')await denied(saveSql,[f.payload()]);
  await f.db.query("select set_config('app.sequence_context','runtime',false)");
  for(const sql of['select public.next_transaction_number(61,1)',"select bank_deposit_private.save_bank_deposit('{}')",'delete from bank_deposit','insert into bank_deposit default values','truncate bank_deposit_line'])await denied(sql);
 }
 assert.deepEqual(await f.snapshot(),before);
});

test('authorized scoped detail and report read the posted deposit while another active company cannot access it',async t=>{
 await tx(t);await f.assume();const saved=await f.save();const detail=await f.value('select public.bank_deposit_detail($1)value',[saved.depositId]);assert.equal(detail.deposit.deposit_id,saved.depositId);assert.equal(detail.lines.length,1);
 const report=await f.value('select public.bank_deposit_report($1::jsonb)value',[{dateFrom:'2026-10-01',dateTo:'2026-10-31'}]);assert.ok(report.rows.some(x=>x.depositId===saved.depositId));
 await f.assume(1,3);assert.equal((await f.value('select public.bank_deposit_detail($1)value',[saved.depositId])).deposit.deposit_id,saved.depositId);
 await f.assume(1,1,2);await denied('select public.bank_deposit_detail($1)',[saved.depositId]);assert.equal(await f.value('select count(*)::int value from bank_deposit'),0);
});

test('a deliberate failure after the bank update rolls back actual reserve deposit posting and bank state',async t=>{
 await tx(t);await f.db.exec(`create function isolated_deposit_failure()returns trigger language plpgsql as $$begin
 if new.bank_account_id=1 then
  if new.balance<>old.balance+100 or not exists(select 1 from bank_deposit where deposit_number='DEP_BAN-00000001')or not exists(select 1 from number_sequences where transaction_type_id=61 and subsidiary_id=1 and current_number=1)then raise exception using errcode='P1765',message='Synthetic bank posting was not reached';end if;
  raise exception using errcode='P1764',message='Synthetic fault after actual bank posting';
 end if;return new;end$$;
 create trigger isolated_deposit_failure after update of balance on bank_account for each row execute function isolated_deposit_failure();`);
 await unchangedDenial(f.payload(),'P1764');await f.db.exec('drop trigger isolated_deposit_failure on bank_account;drop function isolated_deposit_failure()');
 await f.assume();const saved=await f.save();assert.equal((await f.posted(saved.depositId)).deposit_number,'DEP_BAN-00000001');assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

test('normal deposits consume the real runtime capability without granting sequence-maintenance access',async t=>{
 await tx(t);await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='core:number-sequences'");await f.assume();await denied('select public.number_sequence_catalog()');const saved=await f.save();assert.equal((await f.posted(saved.depositId)).deposit_number,'DEP_BAN-00000001');assert.equal(await f.counter(),'1');assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

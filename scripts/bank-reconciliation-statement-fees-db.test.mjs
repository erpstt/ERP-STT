import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedA08ReportRuntime}=await import('./fixtures/isolated-a08-report-runtime.mjs');
let runtime,db,fixture,assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql;
before(async()=>{runtime=await isolatedA08ReportRuntime();fixture=await runtime.createDatabase('bank-fees');db=fixture.db;({assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql}=await import('./fixtures/setup-a08-report-operators.mjs'));});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.value;
test('bank-fees operator uses isolated current SQL, empty CWD and no inherited credentials',()=>{
 assert.equal(process.cwd(),runtime.directory);for(const key of Object.keys(process.env))assert.doesNotMatch(key,/^(?:SUPABASE|PGPASSWORD|PGHOST|DATABASE_URL|ERP_TEST_|SMTP_(?!ENABLED))/i);
 assert.equal(process.env.DISABLE_BACKGROUND_JOBS,'true');assert.equal(process.env.EMAIL_NOTIFICATIONS_ENABLED,'false');
});

const cutoff='2026-10-31';
const register=(ids=[1,3],bank=1,date=cutoff)=>value('select register_bank_statement_fees($1,$2,$3) value',[bank,date,ids]);
const manual=payload=>value('select save_bank_fee($1) value',[payload]);
async function state(){await db.exec('reset role');return{fees:await value('select count(*)::int value from bank_fee'),matches:await value('select count(*)::int value from bank_reconciliation_match'),balance:Number(await value('select balance value from bank_account where bank_account_id=1'))};}
test('current commission wrappers expose manual and statement RPCs but neither overdraft nor reconciliation internal helpers',async t=>{
 await beginIsolatedCase(db,t);
 assert.ok(await value("select to_regprocedure('bank_fee_private.post_bank_fee_internal(jsonb,boolean)')::text value"));
 assert.equal(await value("select to_regprocedure('public.post_bank_fee_internal(jsonb,boolean)')::text value"),null);
 assert.equal(await value("select to_regprocedure('public.ensure_open_bank_reconciliation(bigint,date)')::text value"),null);
 for(const role of ['anon','authenticated','service_role']){
  assert.equal(await value("select has_function_privilege($1,'bank_fee_private.post_bank_fee_internal(jsonb,boolean)','execute') value",[role]),false);
  assert.equal(await value("select has_function_privilege($1,'reconciliation_private.ensure_open_bank_reconciliation(bigint,date)','execute') value",[role]),false);
 }
 assert.equal(await value("select has_function_privilege('authenticated','register_bank_statement_fees(bigint,date,bigint[])','execute') value"),true);
 assert.equal(await value("select has_function_privilege('authenticated','save_bank_fee(jsonb)','execute') value"),true);
 const batch=await value("select pg_get_functiondef('bank_fee_private.register_bank_statement_fees(bigint,date,bigint[])'::regprocedure) value");
 assert.match(batch,/bank_fee_private.post_checked/);assert.match(batch,/reconciliation_private.ensure_open_bank_reconciliation/);
});
test('selected negative statement lines post balanced real journals and become matched exactly once',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);const result=await register();
 assert.equal(result.createdCount,2);assert.equal(result.totalAmount,40);assert.deepEqual(result.matchedStatementLineIds,[1,3]);assert.equal(result.feeIds.length,2);
 await db.exec('reset role');
 const totals=(await db.query('select sum(debit)::float8 debit,sum(credit)::float8 credit from journal_line where journal_id=any($1)',[result.journalIds])).rows[0];assert.deepEqual(totals,{debit:40,credit:40});
 assert.equal(await value('select count(*)::int value from bank_reconciliation_match'),2);
 assert.equal(await value("select count(*)::int value from bank_statement_line where statement_line_id=any($1) and reconciliation_status='CONCILIADO'",[[1,3]]),2);
 const rec=(await db.query('select bank_account_id,reconciliation_date,fiscal_period_id,status from bank_reconciliation where reconciliation_id=$1',[result.reconciliationId])).rows[0];assert.equal(rec.bank_account_id,1);assert.equal(rec.fiscal_period_id,10);assert.equal(rec.status,'ABIERTA');
 const movements=(await db.query("select amount,value_date,reconciliation_status from bank_transaction where transaction_id in(select transaction_id from bank_fee where fee_id=any($1)) order by tran_date",[result.feeIds])).rows;assert.deepEqual(movements.map(row=>Number(row.amount)),[-10,-30]);assert.ok(movements.every(row=>row.reconciliation_status==='CONCILIADO'));
});
test('statement-only overdraft is server-controlled; manual calls cannot enable it with a payload flag',async t=>{
 await beginIsolatedCase(db,t);await db.exec('reset role;update bank_account set balance=5 where bank_account_id=1');await assumeSecurityUser(db);
 await deniedSql(db,'select save_bank_fee($1)',[{bank_account_id:1,fee_date:'2026-10-10',amount:10,p_allow_statement_overdraft:true}],'55000');
 const result=await register([1]);assert.equal(result.createdCount,1);assert.equal((await state()).balance,-5);
});
test('a repeated selection and matched-fee maintenance cannot duplicate or rewrite registered costs',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);const result=await register([1]),before=await state();await assumeSecurityUser(db);
 await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',array[1::bigint])",[],'P0001');
 await deniedSql(db,'select delete_bank_fee($1)',[result.feeIds[0]],'55000');
 await deniedSql(db,'select update_bank_fee($1,$2)',[result.feeIds[0],{bank_account_id:1,fee_date:'2026-10-10',amount:20}],'55000');
 assert.deepEqual(await state(),before);
});
test('foreign lines, duplicates, empty selection and cutoff substitution fail without partial posting',async t=>{
 await beginIsolatedCase(db,t);const before=await state();await assumeSecurityUser(db);
 for(const ids of [[1,2],[1,1],[],null])await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',$1)",[ids],'P0001');
 await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-30',array[1::bigint])",[],'P0001');
 assert.deepEqual(await state(),before);
});
test('positive, future-dated and nonfinite statement amounts cannot enter the commission batch',async t=>{
 await beginIsolatedCase(db,t);
 await db.exec("insert into bank_statement_line values(4,1,'2026-10-15','2026-10-15',15,'SYN-DEPOSIT','Synthetic deposit','Synthetic','PENDIENTE'),(5,1,'2026-11-01','2026-11-01',-15,'SYN-FUTURE','Synthetic future fee','Synthetic','PENDIENTE');update bank_statement_line set amount='NaN' where statement_line_id=3");
 const before=await state();await assumeSecurityUser(db);
 for(const ids of [[1,4],[1,5],[1,3]])await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',$1)",[ids],'P0001');
 assert.deepEqual(await state(),before);
});
test('closed accounting periods and classic or quadratic closed sources protect every financial row',async t=>{
 await beginIsolatedCase(db,t);
 for(const change of ["update fiscal_periods set gl_closed=true where fiscal_period_id=10","insert into bank_reconciliation(bank_account_id,reconciliation_date,status,fiscal_period_id) values(1,'2026-10-31','CERRADA',10)","insert into quadratic_bank_reconciliations values(1,'approved',2026,10)"]){
  await db.exec('reset role;savepoint closed_variant');await db.exec(change);const before=await state();await assumeSecurityUser(db);
  await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',array[1::bigint])",[],'55000');assert.deepEqual(await state(),before);await db.exec('rollback to savepoint closed_variant;release savepoint closed_variant');
 }
});
test('bank and expense ledger assignments remain required before a statement batch',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);await deniedSql(db,"select register_bank_statement_fees(3,'2026-10-31',array[2::bigint])");
 await db.exec('reset role;delete from account_subsidiaries where account_id=103');await assumeSecurityUser(db);
 await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',array[1::bigint])",[],'P0001');assert.equal((await state()).fees,0);
});
test('only the active role create grant authorizes a batch, even when other roles have permission',async t=>{
 await beginIsolatedCase(db,t);
 for(const context of [[1,2,1],[1,3,1],[1,6,1],[2,4,1],[1,5,1],[3,1,2]]){await assumeSecurityUser(db,...context);await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',array[1::bigint])");}
 await assumeSecurityUser(db);assert.equal((await register([1])).createdCount,1);
});
test('commission creation keeps its dedicated permission without borrowing reconciliation edit rights',async t=>{
 await beginIsolatedCase(db,t);await db.exec("update role_access_matrix set can_edit=false where role_id=1 and resource_key='banking:bank-reconciliations'");await assumeSecurityUser(db);
 assert.equal((await register([1])).createdCount,1);
});
test('raw table DML and private helper entrypoints cannot enable statement overdraft or forge matches',async t=>{
 await beginIsolatedCase(db,t);
 for(const role of ['anon','service_role']){await assumeSqlRole(db,role);await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',array[1::bigint])");}
 await assumeSecurityUser(db);for(const sql of ["select bank_fee_private.post_checked('{}',true)","select bank_fee_private.post_bank_fee_internal('{}',true)","select reconciliation_private.ensure_open_bank_reconciliation(1,'2026-10-31')",'insert into bank_fee default values','delete from bank_reconciliation_match'])await deniedSql(db,sql);
});
test('registered-session revocation blocks statement fee posting despite retained role and company assignment',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db);await db.exec('reset role;update sessions set revoked_at=now() where user_id=1');await assumeSecurityUser(db);
 await deniedSql(db,"select register_bank_statement_fees(1,'2026-10-31',array[1::bigint])");assert.equal((await state()).fees,0);
});

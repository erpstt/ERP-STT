import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{setupAccruedPayrollPayablesReport,seedAccruedPayrollJournal,assumeSecurityUser}from'./fixtures/setup-accrued-payroll-payables-report.mjs';
const migration=()=>readFile('supabase/migrations/20261211193813_fix_manual_reversal_duplicate_gl.sql','utf8');
test('real manual reversal with active production row-sync trigger posts exactly one saved GL set and restores caller deferral',async t=>{
 const db=new PGlite();t.after(()=>db.close());await setupAccruedPayrollPayablesReport(db);
 const seed=()=>seedAccruedPayrollJournal(db,{currencyId:2,rate:150,lines:[{accountId:801,credit:100,departmentId:21},{accountId:801,credit:20,departmentId:21},{accountId:801,credit:20,departmentId:21}]});
 const reverse=async source=>{await assumeSecurityUser(db,1,2);const id=(await db.query('select reverse_journal_entry($1)id',[source.journalId])).rows[0].id;await db.exec('reset role');return(await db.query('select *from journal where journal_id=$1',[id])).rows[0];};
 const count=async id=>Number((await db.query('select count(*)n from gl_impact where transaction_id=$1',[id])).rows[0].n);
 const before=await seed();const broken=await reverse(before);assert.equal(await count(broken.transaction_id),before.gl.length*2,'reproduce the production defect with the real row trigger');
 const identity=(await db.query("select oid,proacl::text acl,proowner from pg_proc where oid='journal_entry_private.reverse_journal_entry(bigint)'::regprocedure")).rows[0];
 await db.exec(await migration());assert.deepEqual((await db.query("select oid,proacl::text acl,proowner from pg_proc where oid='journal_entry_private.reverse_journal_entry(bigint)'::regprocedure")).rows[0],identity);
 const source=await seed(),fixed=await reverse(source);assert.equal(await count(fixed.transaction_id),source.gl.length);
 const actual=(await db.query('select account_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx from gl_impact where transaction_id=$1 order by account_id,debit_amount,credit_amount,debit_fx,credit_fx',[fixed.transaction_id])).rows;
 const expected=source.gl.map(g=>({account_id:g.account_id,accounting_book_id:g.accounting_book_id,debit_amount:g.credit_amount,credit_amount:g.debit_amount,debit_fx:g.credit_fx,credit_fx:g.debit_fx}));
 const sort=rows=>rows.map(r=>JSON.stringify(r)).sort();assert.deepEqual(sort(actual),sort(expected));assert.equal((await db.query("select current_setting('nexo.defer_journal_gl_sync',true)v")).rows[0].v||'','');
 // Equal-value source lines are legitimate and both must remain.
 assert.equal(actual.filter(g=>Number(g.debit_fx)===20).length,2);
 const outer=await seed();await db.exec("select set_config('nexo.defer_journal_gl_sync','on',false)");await reverse(outer);assert.equal((await db.query("select current_setting('nexo.defer_journal_gl_sync',true)v")).rows[0].v,'on');await db.exec("select set_config('nexo.defer_journal_gl_sync','',false)");
 await assumeSecurityUser(db,1,2);await assert.rejects(db.query('select reverse_journal_entry($1)',[source.journalId]));await db.exec('reset role');assert.equal((await db.query("select current_setting('nexo.defer_journal_gl_sync',true)v")).rows[0].v||'','');
});
test('bounded historical repair backs up all rows, keeps real equal lines, verifies totals and is idempotent',async t=>{
 const db=new PGlite();t.after(()=>db.close());await setupAccruedPayrollPayablesReport(db);
 const source=await seedAccruedPayrollJournal(db,{date:'2026-11-30',lines:[... [434.25,38.94,368.04,216.37,3526.58].map(credit=>({accountId:801,credit,departmentId:21})),...[3894.62,216.37,19.47,19.47,434.25].map(debit=>({accountId:802,debit,departmentId:21}))]});
 await assumeSecurityUser(db,1,2);const jid=(await db.query('select reverse_journal_entry($1)id',[source.journalId])).rows[0].id;await db.exec('reset role');const target=(await db.query('select *from journal where journal_id=$1',[jid])).rows[0];
 await db.query("update subsidiaries set name='TOTAL TALENT ECUADOR TOTAECUA S.A.'where subsidiary_id=1");await db.query("update journal set journal_number='ASI_NOM-00000020-ECU-TTE'where journal_id=$1",[source.journalId]);await db.query("update journal set journal_number='REV-ASI_NOM-00000020-ECU-TTE',journal_date='2026-11-30'where journal_id=$1",[jid]);await db.query("update gl_impact set posting_date='2026-11-30'where transaction_id=$1",[target.transaction_id]);
 await db.exec("alter table journal add column if not exists created_at timestamptz default clock_timestamp();insert into fiscal_periods(fiscal_period_id,subsidiary_id,start_date,end_date,is_closed)values(11,1,'2026-12-01','2026-12-31',false);");await db.query("update journal set created_at='2026-12-10T16:00Z'where journal_id=$1",[jid]);await db.query('update gl_impact set fiscal_period_id=11 where gl_impact_id in(select gl_impact_id from gl_impact where transaction_id=$1 order by gl_impact_id limit 10)',[target.transaction_id]);
 await db.exec('create table if not exists activos_fijos_propuestas(gl_impact_id bigint);alter table activos_fijos_propuestas add column if not exists gl_impact_id bigint;create table if not exists asset_depreciation(gl_impact_id bigint);alter table asset_depreciation add column if not exists gl_impact_id bigint;');
 await db.exec(await migration());const repair=await readFile('scripts/repairs/repair-duplicate-payroll-reversal.sql','utf8');
 const before=(await db.query('select *from gl_impact where transaction_id=$1',[target.transaction_id])).rows;assert.equal(before.length,20);
 // A changed row invalidates the exact double-set proof and rolls back all work.
 await db.exec('begin');await db.query('update gl_impact set debit_amount=debit_amount+1 where gl_impact_id=$1',[before[0].gl_impact_id]);await assert.rejects(db.exec(repair),/exactly two complete/);await db.exec('rollback');assert.equal(Number((await db.query('select count(*)n from journal_entry_private.reversal_gl_repairs')).rows[0].n),0);
 await db.exec(repair);const after=(await db.query('select *from gl_impact where transaction_id=$1',[target.transaction_id])).rows;assert.equal(after.length,10);assert.equal(after.filter(g=>Number(g.credit_amount)===19.47).length,2);assert.equal(after.reduce((s,g)=>s+Number(g.debit_amount),0),4584.18);assert.equal(after.reduce((s,g)=>s+Number(g.credit_amount),0),4584.18);
 const log=(await db.query('select *from journal_entry_private.reversal_gl_repairs')).rows[0];assert.equal(log.before_rows.length,20);assert.equal(log.after_rows.length,10);assert.equal(log.removed_ids.length,10);
 await db.exec(repair);assert.equal(Number((await db.query('select count(*)n from gl_impact where transaction_id=$1',[target.transaction_id])).rows[0].n),10);assert.equal(Number((await db.query('select count(*)n from journal_entry_private.reversal_gl_repairs')).rows[0].n),1);
});

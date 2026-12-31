import assert from'node:assert/strict';
import{test,before,after}from'node:test';
import{readFile}from'node:fs/promises';
import{setupJournalLocationCorrection,seedLocationCorrection,assumeSecurityUser,deniedSql}from'./fixtures/setup-journal-location-correction.mjs';
let db;
before(async()=>{
 ({db}=await setupJournalLocationCorrection());
 await db.exec(`create schema bank_transfer_private;
 alter table journal add column location_id bigint;
 alter table bank_transfer add column journal_id bigint,add column subsidiary_id bigint,add column status text,add column reversal_journal_id bigint,add column source_amount numeric,add column destination_amount numeric;
 `);
 const sql=(await readFile('supabase/migrations/20261231172855_bank_transfer_location_required.sql','utf8')).replaceAll('\r\n','\n');
 await db.exec('begin');
 // Real generator patches run in the separate bank-transfer fixture. Here the
 // real audit identity, immutable history, source guards and sync sentinel run.
 await db.exec(sql.slice(0,sql.indexOf('-- Exact anchors')));
 await db.exec(sql.slice(sql.indexOf('-- Extend administrative correction')));
 await db.exec('commit');
});
after(()=>db?.close());
const reason='Complete the missing Jamaica location in the approved transfer FX loss.';
async function fixture(t){
 await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));
 const x=await seedLocationCorrection(db);
 await db.query('delete from solicitudes_pago where journal_id=$1',[x.journalId]);await db.query('delete from bank_check_line where check_id=$1',[x.checkId]);await db.query('delete from bank_check where check_id=$1',[x.checkId]);
 await db.query("update journal set journal_type='Transferencia bancaria'where journal_id=$1",[x.journalId]);
 await db.exec("update chart_accounts set account_number='632001'where account_id=103");
 await db.query("insert into bank_transfer(journal_id,transaction_id,subsidiary_id,from_account_id,to_account_id,status,source_amount,destination_amount)values($1,$2,1,1,2,'APROBADA',110,100)",[x.journalId,x.transactionId]);
 return x;
}
async function preview(x){await assumeSecurityUser(db);return(await db.query('select journal_line_location_correction_options($1)r',[x.journalId])).rows[0].r;}
async function controls(x){await db.exec('reset role');return(await db.query('select journal_location_correction_private.controls($1,$2)r',[x.journalId,x.lineId])).rows[0].r;}
const write='select correct_journal_line_location($1,$2,1,$3,$4)r';
test('applied payment corrections keep their existing guarded behavior after the transfer extension',async t=>{
 await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));const x=await seedLocationCorrection(db),p=await preview(x),before=await controls(x);
 await assumeSecurityUser(db);assert.equal((await db.query(write,[x.journalId,x.lineId,p.lines[0].revision,reason])).rows[0].r.success,true);assert.deepEqual(await controls(x),before);
});
test('approved transfer FX loss correction preserves closed period, source, accounts and ledger without a financial repost',async t=>{
 const x=await fixture(t),p=await preview(x),before=await controls(x);assert.equal(p.available,true);assert.equal(p.lines.length,1);
 await assumeSecurityUser(db);const r=(await db.query(write,[x.journalId,x.lineId,p.lines[0].revision,reason])).rows[0].r;assert.equal(r.success,true);assert.deepEqual(await controls(x),before);
 assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[x.lineId])).rows[0].location_id,1);
 const history=(await db.query('select *from journal_location_correction_private.history')).rows[0];assert.equal(history.requested_by,1);assert.equal(history.before_row.location_id,null);assert.equal(history.after_row.location_id,1);
 assert.equal((await db.query('select is_closed and gl_closed closed from fiscal_periods where fiscal_period_id=10')).rows[0].closed,true);
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.write_context')).rows[0].n,0);
});
test('voided, foreign-company, mismatched transaction and non-FX source lines cannot be corrected',async t=>{
 const x=await fixture(t),p=await preview(x);
 for(const change of["status='ANULADA'","subsidiary_id=2","transaction_id=99999"]){
  await db.exec('reset role;savepoint source_change');await db.query('update bank_transfer set '+change+' where journal_id=$1',[x.journalId]);await assumeSecurityUser(db);
  await deniedSql(db,write,[x.journalId,x.lineId,p.lines[0].revision,reason],'55000');await db.exec('reset role;rollback to savepoint source_change;release savepoint source_change');
 }
 await db.exec("update chart_accounts set account_number='615001'where account_id=103");await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,p.lines[0].revision,reason],'55000');
});
test('source-side financial side effects cancel the correction and its complete audit trail',async t=>{
 const x=await fixture(t),p=await preview(x),before=await controls(x);
 await db.exec("create function pg_temp.transfer_side_effect()returns trigger language plpgsql as $$begin update bank_transfer set source_amount=source_amount+1 where journal_id=new.journal_id;return new;end$$;create trigger unexpected_transfer_effect after update on journal_line for each row execute function pg_temp.transfer_side_effect()");
 await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,p.lines[0].revision,reason],'55000');assert.deepEqual(await controls(x),before);assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,0);
});

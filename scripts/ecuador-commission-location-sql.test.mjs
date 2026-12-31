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
 await db.exec(await readFile('supabase/migrations/20261231190724_ecuador_commission_location_correction.sql','utf8')); 
 await db.exec('commit');
});
after(()=>db?.close());
const reason='Complete the missing Ecuador location on a bank-transfer commission.';
async function seed(t,{ecuador=true}={}){
 await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));const x=await seedLocationCorrection(db);
 await db.query('delete from solicitudes_pago where journal_id=$1',[x.journalId]);await db.query('delete from bank_check_line where check_id=$1',[x.checkId]);await db.query('delete from bank_check where check_id=$1',[x.checkId]);
 await db.query("update journal set journal_type='Transferencia bancaria'where journal_id=$1",[x.journalId]);
 if(ecuador)await db.exec("update subsidiaries set name='TOTAL TALENT ECUADOR TOTAECUA S.A.'where subsidiary_id=1");
 await db.exec("update chart_accounts set account_number='631002'where account_id=103");
 await db.query("insert into bank_transfer(journal_id,transaction_id,subsidiary_id,from_account_id,to_account_id,status,source_amount,destination_amount)values($1,$2,1,1,2,'APROBADA',110,100)",[x.journalId,x.transactionId]);return x;
}
async function preview(x){await assumeSecurityUser(db);return(await db.query('select journal_line_location_correction_options($1)r',[x.journalId])).rows[0].r;}
async function revision(x){await db.exec('reset role');return(await db.query('select md5(to_jsonb(l)::text)r from journal_line l where journal_line_id=$1',[x.lineId])).rows[0].r;}
async function controls(x){await db.exec('reset role');return(await db.query('select journal_location_correction_private.controls($1,$2)c',[x.journalId,x.lineId])).rows[0].c;}
const write='select correct_journal_line_location($1,$2,1,$3,$4)r';
test('Ecuador commission is offered and corrected through the existing guard without financial repost or period reopening',async t=>{
 const x=await seed(t),p=await preview(x),before=await controls(x);assert.equal(p.lines.length,1);assert.equal(p.lines[0].accountNumber,'631002');
 await assumeSecurityUser(db);const result=(await db.query(write,[x.journalId,x.lineId,p.lines[0].revision,reason])).rows[0].r;assert.equal(result.success,true);assert.deepEqual(await controls(x),before);
 assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[x.lineId])).rows[0].location_id,1);
 assert.equal((await db.query('select is_closed and gl_closed closed from fiscal_periods where fiscal_period_id=10')).rows[0].closed,true);
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,1);
});
test('commission eligibility stays limited to Ecuador, its commission account and a proven approved transfer',async t=>{
 const x=await seed(t,{ecuador:false}),rev=await revision(x);await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,rev,reason],'55000');
 await db.exec("reset role;update subsidiaries set name='TOTAL TALENT ECUADOR TOTAECUA S.A.'where subsidiary_id=1;update chart_accounts set account_number='615001'where account_id=103");
 await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,rev,reason],'55000');
 await db.exec("reset role;update chart_accounts set account_number='631002'where account_id=103;update bank_transfer set status='ANULADA'");await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,rev,reason],'55000');
});
test('stale revision, wrong location and nonadministrative role still fail before changes',async t=>{
 const x=await seed(t),p=await preview(x);await deniedSql(db,write,[x.journalId,x.lineId,'0'.repeat(32),reason],'PJL01');
 await deniedSql(db,'select correct_journal_line_location($1,$2,2,$3,$4)',[x.journalId,x.lineId,p.lines[0].revision,reason],'42501');
 await assumeSecurityUser(db,1,2,1);await deniedSql(db,write,[x.journalId,x.lineId,p.lines[0].revision,reason],'42501');
});
test('the new scope helper is private and audit failure rolls the correction back',async t=>{
 const x=await seed(t),p=await preview(x),before=await controls(x);
 for(const role of['anon','authenticated','service_role'])assert.equal((await db.query("select has_function_privilege($1,'journal_location_correction_private.is_ecuador_commission(bigint,bigint)','EXECUTE')ok",[role])).rows[0].ok,false);
 await db.exec("create function pg_temp.fail_commission_audit()returns trigger language plpgsql as $$begin raise exception 'Synthetic audit failure';end$$;create trigger reject_commission_audit before insert on event_log for each row execute function pg_temp.fail_commission_audit()");
 await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,p.lines[0].revision,reason],'P0001');assert.deepEqual(await controls(x),before);
});

import assert from'node:assert/strict';
import{test,before,after}from'node:test';
import{readFile}from'node:fs/promises';
import{setupJournalLocationCorrection,assumeSqlRole,deniedSql}from'./fixtures/setup-journal-location-correction.mjs';
let db;
const read=async p=>(await readFile(p,'utf8')).replaceAll('\r\n','\n');
before(async()=>{
 ({db}=await setupJournalLocationCorrection());
 await db.exec(`create schema bank_transfer_private;alter table journal add column location_id bigint,add column fx_revaluation_run_id bigint;
 alter table bank_transfer add column journal_id bigint,add column subsidiary_id bigint,add column status text,add column reversal_journal_id bigint;
 `);
 const bank=await read('supabase/migrations/20261231172855_bank_transfer_location_required.sql');
 await db.exec('begin');await db.exec(bank.slice(0,bank.indexOf('-- Exact anchors')));await db.exec(bank.slice(bank.indexOf('-- Extend administrative correction')));await db.exec('commit');
 await db.exec(await read('scripts/fixtures/fx-revaluation-tables.sql'));await db.exec('alter table fx_revaluation_runs add primary key(run_id)');
 const guard=(await read('scripts/fixtures/fx-revaluation-original-functions.sql')).match(/CREATE OR REPLACE FUNCTION public\.fx_protect_journals\(\)[\s\S]*?end\$function\$;/)?.[0];assert.ok(guard);await db.exec(guard);
 await db.exec(`create trigger fx_protect_lines before insert or update or delete on journal_line for each row execute function fx_protect_journals();
 create trigger fx_protect_header before insert or update or delete on journal for each row execute function fx_protect_journals();
 insert into chart_accounts(account_id,account_number,account_name,category)values(106,'422002','Synthetic unrealized gain','Ingreso'),(107,'632002','Synthetic unrealized loss','Gasto');`);
 await db.exec('begin');await db.exec(await read('supabase/migrations/20261231174340_fx_journal_location_correction.sql'));await db.exec('commit');
});
after(()=>db?.close());
const reason='Complete the missing location in the identified unrealized FX source.';
async function seed(t,{reversal=false,cancellation=false}={}){
 await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));
 await db.exec("insert into fx_revaluation_runs(run_id,subsidiary_id,status,gain_account_id,loss_account_id,closing_rate,snapshot)values(7,1,'CONTABILIZADO',106,107,2,'[]')");
 await db.query("select set_config('nexo.fx_posting','on',true)"); // actual posting context, synthetic source creation only
 const tid=(await db.query("insert into public.\"transaction\"(tran_number,tran_date,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount)values('SYNTHETIC-FX','2026-10-31',1,1,1,10,150)returning transaction_id")).rows[0].transaction_id;
 const jid=(await db.query("insert into journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,total_debit,total_credit,status,journal_type,fx_revaluation_run_id)values('SYNTHETIC-FX','2026-10-31',$1,1,1,10,1,150,150,'CONTABILIZADO','Asiento Diferencial Cambiario',7)returning journal_id",[tid])).rows[0].journal_id;
 const ids=[];for(const [acc,debit,credit]of[[106,0,100],[107,50,0],[101,100,50]])ids.push((await db.query('insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx)values($1,$2,$3,$4,0,0)returning journal_line_id',[jid,acc,debit,credit])).rows[0].journal_line_id);
 await db.query('update fx_revaluation_runs set '+(cancellation?'cancellation_journal_id':reversal?'reversal_journal_id':'journal_id')+'=$1,status=$2 where run_id=7',[jid,cancellation?'REVERSADO':'CONTABILIZADO']);
 await db.query("select set_config('nexo.fx_posting','',true)");await db.exec('update fiscal_periods set is_closed=true,gl_closed=true where fiscal_period_id=10');
 return{jid,tid,ids};
}
async function revision(id){return(await db.query('select md5(to_jsonb(l)::text)r from journal_line l where journal_line_id=$1',[id])).rows[0].r;}
async function correct(x,id=x.ids[0],loc=1,rev=null){return(await db.query('select journal_location_correction_private.correct_fx_location($1,$2,$3,$4,$5,1,1)r',[x.jid,id,loc,rev||await revision(id),reason])).rows[0].r;}
async function snapshot(x){return(await db.query('select journal_location_correction_private.controls($1,$2)r',[x.jid,x.ids[0]])).rows[0].r;}
for(const mode of[{}, {reversal:true}, {cancellation:true}])test('real FX guard permits only the audited missing-location correction in closed period '+JSON.stringify(mode),async t=>{
 const x=await seed(t,mode),before=await snapshot(x);assert.equal((await correct(x)).success,true);assert.deepEqual(await snapshot(x),before);
 assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[x.ids[0]])).rows[0].location_id,1);
 const h=(await db.query('select *from journal_location_correction_private.history')).rows[0];assert.equal(h.actor.type,'SYSTEM_JOB');assert.equal(h.requested_by,1);assert.equal(h.before_row.location_id,null);assert.equal(h.after_row.location_id,1);
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.write_context')).rows[0].n,0);assert.equal((await db.query('select is_closed and gl_closed closed from fiscal_periods where fiscal_period_id=10')).rows[0].closed,true);
});
test('loss is supported, direct edits stay blocked, and the balance-sheet leg cannot use the repair',async t=>{
 const x=await seed(t);await deniedSql(db,'update journal_line set location_id=1 where journal_line_id=$1',[x.ids[0]],'P0001');assert.equal((await correct(x,x.ids[1])).success,true);
 await deniedSql(db,'select journal_location_correction_private.correct_fx_location($1,$2,1,$3,$4,1,1)',[x.jid,x.ids[2],await revision(x.ids[2]),reason],'55000');
});
test('missing source link, foreign location, stale revision and unauthorized requester fail without changes',async t=>{
 const x=await seed(t),rev=await revision(x.ids[0]);const sql='select journal_location_correction_private.correct_fx_location($1,$2,$3,$4,$5,$6,$7)';
 for(const [loc,version,sid,uid,code]of[[2,rev,1,1,'42501'],[1,'0'.repeat(32),1,1,'PJL01'],[1,rev,2,1,'42501'],[1,rev,1,2,'42501']])await deniedSql(db,sql,[x.jid,x.ids[0],loc,version,reason,sid,uid],code);
 await db.exec('update fx_revaluation_runs set journal_id=null where run_id=7');await deniedSql(db,sql,[x.jid,x.ids[0],1,rev,reason,1,1],'55000');
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,0);
});
test('run financial side effects and audit failures roll the whole correction back',async t=>{
 const x=await seed(t),rev=await revision(x.ids[0]);
 await db.exec("create function pg_temp.fx_side_effect()returns trigger language plpgsql as $$begin update fx_revaluation_runs set closing_rate=closing_rate+1 where run_id=7;return new;end$$;create trigger unexpected_fx_effect after update on journal_line for each row execute function pg_temp.fx_side_effect()");
 await deniedSql(db,'select journal_location_correction_private.correct_fx_location($1,$2,1,$3,$4,1,1)',[x.jid,x.ids[0],rev,reason],'55000');
 assert.equal(Number((await db.query('select closing_rate from fx_revaluation_runs where run_id=7')).rows[0].closing_rate),2);assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[x.ids[0]])).rows[0].location_id,null);
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,0);
 await db.exec('drop trigger unexpected_fx_effect on journal_line');await db.exec("create function pg_temp.audit_failure()returns trigger language plpgsql as $$begin raise exception 'Synthetic audit failure';end$$;create trigger reject_fx_audit before insert on event_log for each row execute function pg_temp.audit_failure()");
 await deniedSql(db,'select journal_location_correction_private.correct_fx_location($1,$2,1,$3,$4,1,1)',[x.jid,x.ids[0],rev,reason],'P0001');
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,0);
});
test('clients cannot invoke the maintenance engine and the FX guard retains its invoker security',async t=>{
 const x=await seed(t);
 for(const role of['anon','authenticated','service_role']){
  assert.equal((await db.query("select has_function_privilege($1,'journal_location_correction_private.correct_fx_location(bigint,bigint,bigint,text,text,bigint,bigint)','EXECUTE')ok",[role])).rows[0].ok,false);
 }
 assert.equal((await db.query("select prosecdef from pg_proc where oid='public.fx_protect_journals()'::regprocedure")).rows[0].prosecdef,false);
 await assumeSqlRole(db,'authenticated',{});await deniedSql(db,'select journal_location_correction_private.correct_fx_location($1,$2,1,$3,$4,1,1)',[x.jid,x.ids[0],'0'.repeat(32),reason],'42501');
});

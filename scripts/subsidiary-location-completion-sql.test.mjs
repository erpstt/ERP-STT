import assert from'node:assert/strict';
import{test,before,after}from'node:test';
import{readFile}from'node:fs/promises';
import{setupJournalLocationCorrection,assumeSqlRole,deniedSql}from'./fixtures/setup-journal-location-correction.mjs';
import{functionsIn}from'./fixtures/setup-audit-raw-security.mjs';
let db;
const read=async path=>(await readFile(path,'utf8')).replaceAll('\r\n','\n');
const migration='supabase/migrations/20261231180444_subsidiary_location_completion.sql';
before(async()=>{
 ({db}=await setupJournalLocationCorrection());
 await db.exec(`update subsidiaries set name='S.T.T. HOLDINGS LIMITED'where subsidiary_id=1;
 create schema bank_transfer_private;
 alter table journal add column location_id bigint,add column fx_revaluation_run_id bigint,add column is_opening_balance boolean default false,add column reversed_from_journal_id bigint;
 alter table journal_line add column opening_balance_line_id bigint;
 alter table bank_transfer add column journal_id bigint,add column subsidiary_id bigint,add column status text,add column reversal_journal_id bigint;
 create table opening_balance_runs(id bigint primary key,subsidiary_id bigint,status text,journal_id bigint);
 create table opening_balance_lines(id bigint generated always as identity primary key,run_id bigint,account_id bigint,location_id bigint,debit numeric,credit numeric);
 create table supplier_payment(payment_id bigint primary key,journal_id bigint,transaction_id bigint,bank_account_id bigint,status text,amount_paid numeric);
 create table supplier_payment_application(id bigint,payment_id bigint,amount numeric);
 create table supplier_payment_withholding(id bigint,payment_id bigint,amount numeric);
 create table supplier_advance_application(id bigint,payment_id bigint,source_journal_line_id bigint,amount numeric);
 create table activos_fijos_propuestas(id bigint,subsidiary_id bigint,amount_local numeric);
 create table opening_pending_invoice_items(id bigint primary key,subsidiary_id bigint,amount numeric);
 create table pending_invoice_reversal(reversal_id bigint primary key,reversal_journal_id bigint,source_journal_id bigint,source_opening_pending_id bigint,reversed_local numeric);
 create table pending_invoice_reclassification_items(id bigint,source_journal_id bigint,reclassification_journal_id bigint,source_type text,origin_journal_id bigint);
 `);
 await db.query('select install_actor_audit($1::regclass)',['public.opening_balance_lines']);
 const bank=await read('supabase/migrations/20261231172855_bank_transfer_location_required.sql');
 await db.exec('begin');await db.exec(bank.slice(0,bank.indexOf('-- Exact anchors')));await db.exec(bank.slice(bank.indexOf('-- Extend administrative correction')));await db.exec('commit');
 await db.exec(await read('scripts/fixtures/fx-revaluation-tables.sql'));await db.exec('alter table fx_revaluation_runs add primary key(run_id)');
 const fx=(await read('scripts/fixtures/fx-revaluation-original-functions.sql')).match(/CREATE OR REPLACE FUNCTION public\.fx_protect_journals\(\)[\s\S]*?end\$function\$;/)?.[0];assert.ok(fx);await db.exec(fx);
 await db.exec('begin');await db.exec(await read('supabase/migrations/20261231174340_fx_journal_location_correction.sql'));await db.exec('commit');
 for(const[file,name]of[['20261012150000_opening_fixed_asset_auxiliary.sql','protect_opening_journal_mutation'],['20261021130000_pending_reversal_historical_fx_integrity.sql','guard_pending_reclassification_journal_line']]){
  const fn=functionsIn(await read('supabase/migrations/'+file)).find(x=>x.name===name);assert.ok(fn);await db.exec(fn.sql);
 }
 await db.exec(`create trigger a_protect_opening before insert or update or delete on journal_line for each row execute function protect_opening_journal_mutation();
 create trigger fx_protect_lines before insert or update or delete on journal_line for each row execute function fx_protect_journals();
 create trigger guard_pending_reclassification before insert or update or delete on journal_line for each row execute function guard_pending_reclassification_journal_line();`);
});
after(()=>db?.close());
const reason='Complete all missing subsidiary locations using its single mapped location.';
async function begin(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
async function addJournal(kind,{fx=false,opening=false}={}){
 const tid=(await db.query("insert into public.\"transaction\"(tran_number,tran_date,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount)values('SYNTHETIC','2026-10-31',1,1,1,10,100)returning transaction_id")).rows[0].transaction_id;
 // Legacy source snapshot: before this migration, automatic generators left
 // both principal and counterparty lines without locations.
 const jid=(await db.query("insert into journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,total_debit,total_credit,status,journal_type)values('SYNTHETIC','2026-10-31',$1,1,1,10,1,100,100,'CONTABILIZADO','LEGACY')returning journal_id",[tid])).rows[0].journal_id;
 const ids=[];for(const[acc,d,c]of[[103,100,0],[101,0,100]])ids.push((await db.query('insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx)values($1,$2,$3,$4,0,0)returning journal_line_id',[jid,acc,d,c])).rows[0].journal_line_id);
 await db.query('update journal set journal_type=$2,is_opening_balance=$3,fx_revaluation_run_id=$4 where journal_id=$1',[jid,kind,opening,fx?7:null]);
 return{jid,tid,ids};
}
async function seed(t){
 await begin(t);const items=[];
 const check=await addJournal('TRANSFERENCIA');items.push(check);
 const cid=(await db.query("insert into bank_check(journal_id,transaction_id,subsidiary_id,bank_account_id,amount,status)values($1,$2,1,1,100,'APROBADA')returning check_id",[check.jid,check.tid])).rows[0].check_id;
 await db.query("insert into solicitudes_pago(journal_id,check_id,estado)values($1,$2,'APLICADO')",[check.jid,cid]);
 const transfer=await addJournal('Transferencia bancaria');items.push(transfer);await db.query("insert into bank_transfer(journal_id,transaction_id,subsidiary_id,from_account_id,to_account_id,status)values($1,$2,1,1,2,'APROBADA')",[transfer.jid,transfer.tid]);
 const payment=await addJournal('PAGO_PROVEEDOR');items.push(payment);await db.query("insert into supplier_payment values(1,$1,$2,1,'APROBADO',100)",[payment.jid,payment.tid]);await db.exec('insert into supplier_payment_application values(1,1,100)');
 const pending=await addJournal('Reversión de Pendiente de Facturar');items.push(pending);await db.exec('insert into opening_pending_invoice_items values(1,1,100)');await db.query('insert into pending_invoice_reversal values(1,$1,null,1,100)',[pending.jid]);
 const fx=await addJournal('Asiento Diferencial Cambiario',{fx:true});items.push(fx);await db.query("insert into fx_revaluation_runs(run_id,subsidiary_id,status,journal_id,closing_rate,snapshot)values(7,1,'CONTABILIZADO',$1,2,'[]')",[fx.jid]);
 // Link opening lines before enabling the actual opening source guard.
 const opening=await addJournal('APERTURA');items.push(opening);await db.query("insert into opening_balance_runs values(1,1,'POSTED',$1)",[opening.jid]);
 for(const[i,lid]of opening.ids.entries()){
  const id=(await db.query('insert into opening_balance_lines(run_id,account_id,debit,credit)values(1,$1,$2,$3)returning id',[i?101:103,i?0:100,i?100:0])).rows[0].id;
  // Seed the authoritative opening linkage on legacy INSERT, before the
  // source header becomes protected. The real GL sync sentinel stays enabled.
  const old=(await db.query('select account_id,debit,credit from journal_line where journal_line_id=$1',[lid])).rows[0];
  await db.query('delete from journal_line where journal_line_id=$1',[lid]);
  opening.ids[i]=(await db.query('insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,opening_balance_line_id)values($1,$2,$3,$4,0,0,$5)returning journal_line_id',[opening.jid,old.account_id,old.debit,old.credit,id])).rows[0].journal_line_id;
 }
 await db.query('update journal set is_opening_balance=true where journal_id=$1',[opening.jid]);
 await db.exec('update fiscal_periods set is_closed=true,gl_closed=true where fiscal_period_id=10');
 await db.exec(await read(migration));return items;
}
async function plan(){return(await db.query('select journal_location_correction_private.subsidiary_plan(1)p,md5(journal_location_correction_private.subsidiary_plan(1)::text)revision')).rows[0];}
const apply='select journal_location_correction_private.complete_subsidiary_locations($1,$2,$3,$4,$5)r';
async function complete(revision){return(await db.query(apply,[1,1,revision,reason,1])).rows[0].r;}
test('whole-company correction covers original and counterparty lines in every proven source and preserves closed-period finances',async t=>{
 const items=await seed(t),p=await plan(),lineIds=p.p.lines.map(l=>l.journal_line_id),openingIds=p.p.opening.map(l=>l.id);
 const before=(await db.query('select journal_location_correction_private.subsidiary_controls(1,$1,$2)c',[lineIds,openingIds])).rows[0].c;
 const r=await complete(p.revision);assert.equal(r.lines,12);assert.equal(r.opening,2);assert.equal(r.financialControlsUnchanged,true);
 assert.deepEqual((await db.query('select journal_location_correction_private.subsidiary_controls(1,$1,$2)c',[lineIds,openingIds])).rows[0].c,before);
 assert.equal((await plan()).p.lines.length,0);assert.equal((await plan()).p.opening.length,0);
 const history=(await db.query('select *from journal_location_correction_private.history')).rows;assert.equal(history.length,12);assert.ok(history.every(h=>h.actor.type==='SYSTEM_JOB'&&h.requested_by===1));
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.write_context')).rows[0].n,0);
 assert.equal((await db.query('select is_closed and gl_closed closed from fiscal_periods where fiscal_period_id=10')).rows[0].closed,true);
 for(const x of[items[0],items[3],items[4],items[5]])await deniedSql(db,'update journal_line set debit=debit+1 where journal_line_id=$1',[x.ids[0]],'P0001');
});
test('multiple locations, stale plan, foreign company and unauthorized requester cannot change any row',async t=>{
 await seed(t);const p=await plan();
 for(const args of[[1,2,p.revision,reason,1],[1,1,'0'.repeat(32),reason,1],[2,2,p.revision,reason,1],[1,1,p.revision,reason,2]])await deniedSql(db,apply,args,args[2]==='0'.repeat(32)?'PJL01':'42501');
 await db.exec("insert into locations values(3,'Another local');insert into location_subsidiaries values(3,1)");await deniedSql(db,apply,[1,1,p.revision,reason,1],'42501');assert.equal((await plan()).p.lines.length,12);
});
test('unknown or broken document references abort the entire batch before writing',async t=>{
 const items=await seed(t);await db.query("update bank_transfer set status='ANULADA'where journal_id=$1",[items[1].jid]);const p=await plan();await deniedSql(db,apply,[1,1,p.revision,reason,1],'55000');assert.equal((await plan()).p.lines.length,12);
});
test('financial side effects and event failures roll back all line and opening changes',async t=>{
 await seed(t);const p=await plan();await db.exec("create function pg_temp.financial_effect()returns trigger language plpgsql as $$begin update supplier_payment set amount_paid=amount_paid+1;return new;end$$;create trigger unexpected_financial_effect after update on journal_line for each row execute function pg_temp.financial_effect()");
 await deniedSql(db,apply,[1,1,p.revision,reason,1],'55000');assert.equal((await plan()).p.lines.length,12);assert.equal((await plan()).p.opening.length,2);assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,0);
 await db.exec('drop trigger unexpected_financial_effect on journal_line');await db.exec("create function pg_temp.event_failure()returns trigger language plpgsql as $$begin raise exception 'Synthetic audit failure';end$$;create trigger reject_completion_event before insert on event_log for each row execute function pg_temp.event_failure()");
 await deniedSql(db,apply,[1,1,p.revision,reason,1],'P0001');assert.equal((await plan()).p.opening.length,2);
});
test('new automatic entries and opening rows inherit a sole mapped location; multiple locations are never guessed',async t=>{
 await seed(t);const j=(await db.query('select journal_id from journal where journal_type=$1',['PAGO_PROVEEDOR'])).rows[0].journal_id;
 const id=(await db.query('insert into journal_line(journal_id,account_id,debit,credit)values($1,103,0,0)returning journal_line_id,location_id',[j])).rows[0];assert.equal(id.location_id,1);
 const source=(await db.query('insert into opening_balance_lines(run_id,account_id,debit,credit)values(1,103,0,0)returning location_id')).rows[0];assert.equal(source.location_id,1);
 const fx=(await db.query('select journal_id from journal where fx_revaluation_run_id=7')).rows[0].journal_id;
 await db.query("select set_config('nexo.fx_posting','on',true)"); // legitimate synthetic FX generation
 assert.equal((await db.query('insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx)values($1,103,0,0,0,0)returning location_id',[fx])).rows[0].location_id,1);
 await db.query("select set_config('nexo.fx_posting','',true)");
 await db.exec("insert into locations values(3,'Another local');insert into location_subsidiaries values(3,1)");const ambiguous=(await db.query('insert into journal_line(journal_id,account_id,debit,credit)values($1,103,0,0)returning location_id',[j])).rows[0];assert.equal(ambiguous.location_id,null);
 await db.query('update journal set location_id=3 where journal_id=$1',[j]);assert.equal((await db.query('insert into journal_line(journal_id,account_id,debit,credit)values($1,103,0,0)returning location_id',[j])).rows[0].location_id,3);
});
test('bulk maintenance remains private and cannot be invoked by application or service clients',async t=>{
 await seed(t);for(const role of['anon','authenticated','service_role'])assert.equal((await db.query("select has_function_privilege($1,'journal_location_correction_private.complete_subsidiary_locations(bigint,bigint,text,text,bigint)','EXECUTE')ok",[role])).rows[0].ok,false);
 await assumeSqlRole(db,'authenticated',{});await deniedSql(db,apply,[1,1,'0'.repeat(32),reason,1],'42501');
});
test('other subsidiaries retain their insert behavior and cannot receive bulk completion even with administrator access',async t=>{
 await seed(t);
 const tid=(await db.query("insert into public.\"transaction\"(tran_number,tran_date,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount)values('FOREIGN-SYNTHETIC','2026-10-31',2,1,1,10,0)returning transaction_id")).rows[0].transaction_id;
 const jid=(await db.query("insert into journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,status)values('FOREIGN-SYNTHETIC','2026-10-31',$1,2,1,10,1,'CONTABILIZADO')returning journal_id",[tid])).rows[0].journal_id;
 const line=(await db.query('insert into journal_line(journal_id,account_id,debit,credit)values($1,103,0,0)returning journal_line_id,location_id',[jid])).rows[0];assert.equal(line.location_id,null);
 const revision=(await db.query('select md5(journal_location_correction_private.subsidiary_plan(2)::text)r')).rows[0].r;
 await deniedSql(db,apply,[2,2,revision,reason,1],'42501');
 assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[line.journal_line_id])).rows[0].location_id,null);
 await db.exec("update subsidiaries set name='S.T.T. HOLDINGS LIMITED'where subsidiary_id=2");
 assert.equal((await db.query('select journal_location_correction_private.in_completion_scope(1)ok')).rows[0].ok,false);
});

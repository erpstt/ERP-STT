import assert from'node:assert/strict';
import {test,before,after}from'node:test';
import {setupJournalLocationCorrection,seedLocationCorrection,assumeSecurityUser,assumeSqlRole,deniedSql}from'./fixtures/setup-journal-location-correction.mjs';
let db;before(async()=>{({db}=await setupJournalLocationCorrection());});after(()=>db?.close());
const write='select public.correct_journal_line_location($1,$2,$3,$4,$5)r',reason='Complete the missing location without changing the applied payment.';
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));return seedLocationCorrection(db);}
async function options(x){await assumeSecurityUser(db);return(await db.query('select public.journal_line_location_correction_options($1)r',[x.journalId])).rows[0].r;}
async function snapshot(x){await db.exec('reset role');return(await db.query('select journal_location_correction_private.controls($1,$2)r',[x.journalId,x.lineId])).rows[0].r;}
async function correct(x,preview,patch={}){await assumeSecurityUser(db);return(await db.query(write,[x.journalId,patch.lineId??x.lineId,patch.locationId??1,patch.revision??preview.lines[0].revision,patch.reason??reason])).rows[0].r;}

test('administrator corrects exactly one expense location in a closed period with an applied payment and zero financial reposts',async t=>{
 const x=await tx(t),p=await options(x),before=await snapshot(x);assert.equal(p.available,true);assert.equal(p.lines.length,1);assert.equal(p.lines[0].locationId,null);
 const r=await correct(x,p);assert.equal(r.success,true);assert.equal(r.locationId,1);assert.deepEqual(await snapshot(x),before);
 const line=(await db.query('select location_id from journal_line where journal_line_id=$1',[x.lineId])).rows[0];assert.equal(line.location_id,1);
 assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.write_context')).rows[0].n,0);
 assert.equal((await db.query('select is_closed and gl_closed closed from fiscal_periods where fiscal_period_id=10')).rows[0].closed,true);
 assert.equal((await db.query('select estado from solicitudes_pago where journal_id=$1',[x.journalId])).rows[0].estado,'APLICADO');
 const audit=(await db.query('select * from journal_location_correction_private.history')).rows[0];assert.equal(audit.reason,reason);assert.equal(audit.before_row.location_id,null);assert.equal(audit.after_row.location_id,1);assert.equal(audit.requested_by,1);assert.equal(audit.actor.email,'synthetic-1@example.invalid');
 assert.equal((await db.query("select count(*)::int n from event_log where event_type='JOURNAL_LINE_LOCATION_CORRECTION'")).rows[0].n,1);
});
test('ordinary direct editing remains blocked even for the DB owner without the correction context',async t=>{
 const x=await tx(t);await deniedSql(db,'update journal_line set location_id=1 where journal_line_id=$1',[x.lineId],'P0001');
 await deniedSql(db,'update journal_line set debit=101 where journal_line_id=$1',[x.lineId],'P0001');
 assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[x.lineId])).rows[0].location_id,null);
});
test('readers, non-administrative editors and other active subsidiaries cannot invoke the correction',async t=>{
 const x=await tx(t),p=await options(x);
 for(const [user,role,sid]of[[1,2,1],[1,3,1],[1,1,2]]){await assumeSecurityUser(db,user,role,sid);await deniedSql(db,write,[x.journalId,x.lineId,1,p.lines[0].revision,reason],'42501');}
});
test('a foreign location, stale revision, wrong line and short reason are rejected without state changes',async t=>{
 const x=await tx(t),p=await options(x),before=await snapshot(x);await assumeSecurityUser(db);
 for(const [line,loc,revision,note,code]of[[x.lineId,2,p.lines[0].revision,reason,'42501'],[x.lineId,1,'0'.repeat(32),reason,'PJL01'],[99999,1,p.lines[0].revision,reason,'42501'],[x.lineId,1,p.lines[0].revision,'short','22023']])await deniedSql(db,write,[x.journalId,line,loc,revision,note],code);
 assert.deepEqual(await snapshot(x),before);
});
test('a paid source outside expense/cost categories is not eligible',async t=>{
 const x=await tx(t),bankLine=(await db.query('select journal_line_id id from journal_line where journal_id=$1 and account_id=101',[x.journalId])).rows[0].id;
 const revision=(await db.query('select md5(to_jsonb(l)::text)r from journal_line l where journal_line_id=$1',[bankLine])).rows[0].r;await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,bankLine,1,revision,reason],'55000');
});
test('audit failure rolls back the location, context, history and central audit rows',async t=>{
 const x=await tx(t),p=await options(x),before=await snapshot(x);await db.exec("create function pg_temp.reject_location_event()returns trigger language plpgsql as $$begin if new.event_type='JOURNAL_LINE_LOCATION_CORRECTION'then raise exception 'Synthetic audit failure';end if;return new;end$$;create trigger reject_location_event before insert on event_log for each row execute function pg_temp.reject_location_event()");
 await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,1,p.lines[0].revision,reason],'P0001');assert.deepEqual(await snapshot(x),before);assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,0);assert.equal((await db.query('select location_id from journal_line where journal_line_id=$1',[x.lineId])).rows[0].location_id,null);
});
test('repeat submissions with old revision cannot create another correction',async t=>{
 const x=await tx(t),p=await options(x);await correct(x,p);await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,1,p.lines[0].revision,reason],'PJL01');await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from journal_location_correction_private.history')).rows[0].n,1);
});
test('a no-longer-applied request blocks correction even if the line revision is unchanged',async t=>{
 const x=await tx(t),p=await options(x);await db.exec('reset role');await db.query("update solicitudes_pago set estado='BORRADOR'where journal_id=$1",[x.journalId]);const before=await snapshot(x);await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,1,p.lines[0].revision,reason],'55000');assert.deepEqual(await snapshot(x),before);
});
test('the private context cannot authorize a simultaneous change to money or other dimensions',async t=>{
 const x=await tx(t),old=(await db.query('select to_jsonb(l)r from journal_line l where journal_line_id=$1',[x.lineId])).rows[0].r;
 await db.query('insert into journal_location_correction_private.write_context values(txid_current(),pg_backend_pid(),$1,$2,1)',[x.lineId,old]);
 const valid=(await db.query('select journal_location_correction_private.authorized_change($1,$2)ok',[old,{...old,location_id:1,debit:101}])).rows[0].ok;assert.equal(valid,false);await deniedSql(db,'update journal_line set location_id=1,debit=101 where journal_line_id=$1',[x.lineId],'P0001');
});
test('an unexpected financial side effect in another trigger cancels the complete correction',async t=>{
 const x=await tx(t),p=await options(x),before=await snapshot(x);await db.exec("create function pg_temp.synthetic_financial_effect()returns trigger language plpgsql security definer as $$begin update bank_check set amount=amount+1 where journal_id=new.journal_id;return new;end$$;create trigger zz_synthetic_effect after update on journal_line for each row execute function pg_temp.synthetic_financial_effect()");await assumeSecurityUser(db);await deniedSql(db,write,[x.journalId,x.lineId,1,p.lines[0].revision,reason],'55000');assert.deepEqual(await snapshot(x),before);
});
test('owner-only maintenance retains the real database actor and separately records the authorized requester',async t=>{
 const x=await tx(t),p=await options(x);await assumeSqlRole(db,'service_role',{});await db.exec('reset role');
 const r=(await db.query('select journal_location_correction_private.apply_correction($1,$2,1,$3,$4,1,1)r',[x.journalId,x.lineId,p.lines[0].revision,reason])).rows[0].r;assert.equal(r.success,true);
 const h=(await db.query('select requested_by,actor from journal_location_correction_private.history')).rows[0];assert.equal(h.requested_by,1);assert.equal(h.actor.type,'SYSTEM_JOB');
});
test('private engine and context are owner-only, public RPCs require authenticated access and history is immutable',async t=>{
 const x=await tx(t),p=await options(x);await correct(x,p);await db.exec('reset role');
 for(const role of['anon','authenticated','service_role']){
  for(const table of['write_context','history'])assert.equal((await db.query("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')ok",[role,'journal_location_correction_private.'+table])).rows[0].ok,false);
  assert.equal((await db.query("select has_function_privilege($1,'journal_location_correction_private.apply_correction(bigint,bigint,bigint,text,text,bigint,bigint)','EXECUTE')ok",[role])).rows[0].ok,false);
 }
 for(const role of['anon','service_role'])assert.equal((await db.query("select has_function_privilege($1,'public.correct_journal_line_location(bigint,bigint,bigint,text,text)','EXECUTE')ok",[role])).rows[0].ok,false);
 await deniedSql(db,'delete from journal_location_correction_private.history',[],'55000');
});

import assert from'node:assert/strict';
import {test,before,after}from'node:test';
import {setupGroupedBankMatch,seedGroupedSources,assumeSecurityUser,assumeSqlRole,deniedSql}from'./fixtures/setup-grouped-bank-match.mjs';
let db;
before(async()=>{({db}=await setupGroupedBankMatch());});
after(()=>db?.close());
const sql='select public.match_bank_movements($1,$2,$3,$4)result';
async function tx(t,options){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));return seedGroupedSources(db,options);}
async function match(x){await assumeSecurityUser(db);return(await db.query(sql,[x.bank,x.cutoff,x.book,x.statement])).rows[0].result;}
async function unmatch(x,id){await assumeSecurityUser(db);return(await db.query('select public.unmatch_bank_reconciliation($1,$2,$3)result',[x.bank,x.cutoff,id])).rows[0].result;}
async function checkDeferred(){await db.exec('reset role;set constraints bank_match_group_complete immediate;set constraints bank_match_group_complete deferred');}
async function state(){await db.exec('reset role');return(await db.query("select jsonb_build_object('links',(select coalesce(jsonb_agg(to_jsonb(m)order by match_id),'[]')from bank_reconciliation_match m),'books',(select jsonb_agg(to_jsonb(b)order by bank_tran_id)from bank_transaction b),'lines',(select jsonb_agg(to_jsonb(l)order by statement_line_id)from bank_statement_line l),'headers',(select coalesce(jsonb_agg(to_jsonb(r)order by reconciliation_id),'[]')from bank_reconciliation r))s")).rows[0].s;}

test('one ERP withdrawal matches two statement withdrawals, projects one identity, and releases all members from either side',async t=>{
 const x=await tx(t),r=await match(x);assert.equal(r.success,true);assert.equal(r.erpCount,1);assert.equal(r.statementCount,2);assert.equal(r.bookTotal,-132756.35);assert.equal(r.statementTotal,-132756.35);assert.ok(r.matchGroupId);await checkDeferred();
 await assumeSecurityUser(db);const report=(await db.query('select run_bank_reconciliation_report($1)r',[{bankAccountId:1,dateFrom:'2026-10-01',dateTo:x.cutoff}])).rows[0].r;
 const book=report.rows.find(row=>row.id===x.book[0]),lines=report.statementLines.filter(row=>x.statement.includes(row.statement_line_id));
 assert.equal(book.match_id,r.matchId);assert.equal(book.can_unmatch,true);assert.equal(lines.length,2);assert.ok(lines.every(row=>row.match_id===r.matchId&&row.can_unmatch));
 await db.exec('reset role');const anyMember=(await db.query('select max(match_id)id from bank_reconciliation_match')).rows[0].id;
 const undone=await unmatch(x,anyMember);assert.deepEqual(undone.bankTransactionIds,x.book);assert.deepEqual(undone.statementLineIds,x.statement);await checkDeferred();
 const actual=await state();assert.equal(actual.links.length,0);assert.equal(actual.books.find(row=>row.bank_tran_id===x.book[0]).reconciliation_status,'PENDIENTE_EN_TRANSITO');assert.ok(actual.lines.filter(row=>x.statement.includes(row.statement_line_id)).every(row=>row.reconciliation_status==='PENDIENTE'));
});
for(const [label,book,statement]of[['many ERP to one statement',[10.1,20.2],[30.3]],['many to many with unequal row counts',[10,20,30],[25,35]],['legacy one to one',[25],[25]],['signed totals',[100,-40],[70,-10]]])test(label,async t=>{
 const x=await tx(t,{book,statement}),before=await state(),r=await match(x);assert.equal(r.erpCount,book.length);assert.equal(r.statementCount,statement.length);await checkDeferred();await unmatch(x,r.matchId);await checkDeferred();
 const after=await state(),withoutActor=row=>Object.fromEntries(Object.entries(row).filter(([key])=>!key.startsWith('updated_')));
 assert.deepEqual(after.books.map(withoutActor),before.books.map(withoutActor));assert.deepEqual(after.lines.map(withoutActor),before.lines.map(withoutActor));
});

test('different totals roll back without matching a subset or creating a header',async t=>{
 const x=await tx(t,{statement:[-4067.04,-128689.30]}),before=await state();await assumeSecurityUser(db);await deniedSql(db,sql,[x.bank,x.cutoff,x.book,x.statement],'PBM02');assert.deepEqual(await state(),before);
});
test('duplicate, missing and oversized selections are rejected',async t=>{
 const x=await tx(t);await assumeSecurityUser(db);
 for(const [book,lines]of[[[],x.statement],[[x.book[0],x.book[0]],x.statement],[x.book,[...x.statement,x.statement[0]]],[Array.from({length:101},(_,i)=>i+1),x.statement]])await deniedSql(db,sql,[x.bank,x.cutoff,book,lines],'22023');
 await deniedSql(db,sql,[x.bank,x.cutoff,[999999],x.statement],'PBM01');
});
test('already matched sources cannot be reused and second attempt is atomic',async t=>{
 const x=await tx(t);await match(x);await checkDeferred();const before=await state();await assumeSecurityUser(db);await deniedSql(db,sql,[x.bank,x.cutoff,x.book,x.statement],'PBM01');assert.deepEqual(await state(),before);
});
test('active company, assigned role, closed accounting period and cutoff remain authoritative',async t=>{
 const x=await tx(t);await assumeSecurityUser(db,1,3,1);await deniedSql(db,sql,[x.bank,x.cutoff,x.book,x.statement],'42501');
 await assumeSecurityUser(db,1,1,2);await deniedSql(db,sql,[x.bank,x.cutoff,x.book,x.statement],'42501');
 await assumeSecurityUser(db);await deniedSql(db,sql,[x.bank,'2026-10-29',x.book,x.statement],'PBM01');
 await db.exec('reset role;update fiscal_periods set is_closed=true where subsidiary_id=1');await assumeSecurityUser(db);await deniedSql(db,sql,[x.bank,x.cutoff,x.book,x.statement],'55000');
});
test('closed reconciliation protects matching and undo',async t=>{
 const x=await tx(t),r=await match(x);await checkDeferred();await db.query("update bank_reconciliation set status='CERRADA',closed_at=now()where reconciliation_id=$1",[r.reconciliationId]);await assumeSecurityUser(db);await deniedSql(db,'select unmatch_bank_reconciliation($1,$2,$3)',[x.bank,x.cutoff,r.matchId],'55000');
});
test('bulk preview counts a complete group once and its atomic inverse releases every member',async t=>{
 const x=await tx(t),r=await match(x);await checkDeferred();await assumeSecurityUser(db);
 const p=(await db.query('select preview_bank_reconciliation_unmatch_all($1,$2)p',[x.bank,x.cutoff])).rows[0].p;assert.equal(p.canUnmatch,true);assert.equal(p.matchCount,1);
 const result=(await db.query('select unmatch_all_bank_reconciliation($1,$2,$3,$4,$5)r',[x.bank,x.cutoff,p.statementId,p.fingerprint,p.matchCount])).rows[0].r;
 assert.equal(result.unmatchedCount,1);assert.deepEqual(result.matchIds,[r.matchId]);await checkDeferred();assert.equal((await state()).links.length,0);
});
test('bulk fingerprint observes any member change and denies stale confirmation',async t=>{
 const x=await tx(t);await match(x);await checkDeferred();await assumeSecurityUser(db);const p=(await db.query('select preview_bank_reconciliation_unmatch_all($1,$2)p',[x.bank,x.cutoff])).rows[0].p;
 await db.exec('reset role');await db.query("update bank_statement_line set description='Synthetic revised note'where statement_line_id=$1",[x.statement[1]]);const before=await state();await assumeSecurityUser(db);
 await deniedSql(db,'select unmatch_all_bank_reconciliation($1,$2,$3,$4,$5)',[x.bank,x.cutoff,p.statementId,p.fingerprint,p.matchCount],'PBU01');assert.deepEqual(await state(),before);
});
test('a retained closed timestamp or a quadratic reference blocks the complete inverse',async t=>{
 const x=await tx(t),r=await match(x);await checkDeferred();await db.query('update bank_reconciliation set closed_at=now()where reconciliation_id=$1',[r.reconciliationId]);const before=await state();await assumeSecurityUser(db);await deniedSql(db,'select unmatch_bank_reconciliation($1,$2,$3)',[x.bank,x.cutoff,r.matchId],'PBU01');assert.deepEqual(await state(),before);
 await db.query('update bank_reconciliation set closed_at=null where reconciliation_id=$1',[r.reconciliationId]);
 const q=(await db.query("insert into quadratic_bank_reconciliations(subsidiary_id,bank_account_id,period_year,period_month,status,created_by)values(1,1,2026,10,'draft',1)returning reconciliation_id")).rows[0].reconciliation_id;
 await db.query("insert into quadratic_reconciliation_items(reconciliation_id,item_type,adjustment_side,description,transaction_date,amount,bank_tran_id,created_by)values($1,'BANK_ERROR','BANK','Synthetic group conflict','2026-10-30',0,$2,1)",[q,x.book[0]]);await assumeSecurityUser(db);await deniedSql(db,'select unmatch_bank_reconciliation($1,$2,$3)',[x.bank,x.cutoff,r.matchId],'PBU01');
});
test('an audit failure rolls back every grouped source status and link',async t=>{
 const x=await tx(t),before=await state();await db.exec("create function pg_temp.fail_group_audit()returns trigger language plpgsql as $$begin if new.event_type='BANK_RECONCILIATION_MATCH'then raise exception 'Synthetic audit failure';end if;return new;end$$;create trigger fail_group_audit before insert on public.event_log for each row execute function pg_temp.fail_group_audit()");await assumeSecurityUser(db);await deniedSql(db,sql,[x.bank,x.cutoff,x.book,x.statement],'P0001');assert.deepEqual(await state(),before);
});
test('deferred invariant prevents incomplete groups while keeping source uniqueness',async t=>{
 const x=await tx(t);await match(x);await checkDeferred();await db.exec('savepoint incomplete');await db.query('delete from bank_reconciliation_match where statement_line_id=$1',[x.statement[1]]);
 await assert.rejects(db.exec('set constraints bank_match_group_complete immediate'),error=>error.code==='PBM02');await db.exec('rollback to incomplete;release incomplete');
});
test('audit records the authenticated actor and complete member ids without changing ledger amounts',async t=>{
 const x=await tx(t),r=await match(x);await checkDeferred();
 const e=(await db.query("select details,created_by_email from event_log where event_type='BANK_RECONCILIATION_MATCH'order by event_id desc limit 1")).rows[0];
 assert.equal(e.created_by_email,'synthetic-1@example.invalid');assert.deepEqual(e.details.bankTransactionIds,x.book);assert.deepEqual(e.details.statementLineIds,x.statement);assert.equal(e.details.matchGroupId,r.matchGroupId);
});
test('new RPC is authenticated-only and private helpers/raw writes remain unavailable',async()=>{
 for(const role of['anon','service_role'])assert.equal((await db.query("select has_function_privilege($1,'public.match_bank_movements(bigint,date,bigint[],bigint[])','execute')ok",[role])).rows[0].ok,false);
 assert.equal((await db.query("select has_function_privilege('authenticated','public.match_bank_movements(bigint,date,bigint[],bigint[])','execute')ok")).rows[0].ok,true);
 for(const role of['anon','service_role','authenticated'])for(const signature of['reconciliation_private.match_snapshot(bigint)','reconciliation_private.validate_match_group()'])assert.equal((await db.query('select has_function_privilege($1,$2,\'execute\')ok',[role,signature])).rows[0].ok,false);
 for(const role of['anon','service_role','authenticated'])assert.equal((await db.query("select has_table_privilege($1,'public.bank_reconciliation_match','INSERT,UPDATE,DELETE')ok",[role])).rows[0].ok,false);
});

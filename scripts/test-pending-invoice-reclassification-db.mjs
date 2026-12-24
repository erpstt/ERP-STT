

import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated pending reclassification tests accept no arguments.\n');process.exit(2);}
const {setupPendingInvoiceReclassificationIsolated}=await import('./fixtures/setup-pending-invoice-reclassification-isolated.mjs');
// Current protected engines only. The three legacy presentation repairs and
// malformed-history tolerance fixtures requiring privileged bypass remain
// separate pending work; this operator never replays their migrations.
let f;
before(async()=>{f=await setupPendingInvoiceReclassificationIsolated();});after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');assert.equal(await f.contexts(),0);f.boundary.assertClean();});await f.assume();}
async function rejected(run,codes='P0001',message){await f.db.exec('savepoint denied');try{await assert.rejects(run,error=>{assert.ok([codes].flat().includes(error.code),String(error.code)+': '+error.message);if(message)assert.match(error.message,message);return true;});}finally{await f.db.exec('rollback to savepoint denied;release savepoint denied');}}
async function atomic(run,codes='P0001',message){const before=await f.state();await f.assume();await rejected(run,codes,message);assert.deepEqual(await f.state(),before);}
const eq=async(actual,expected)=>assert.equal(await f.value('select $1::numeric=$2::numeric value',[actual,expected]),true,String(actual)+' != '+expected);
const calc=(sql,args)=>f.value('select('+sql+')::text value',args);
async function balanced(jid,rate){const row=await f.posted(jid);await eq(row.debit,row.credit);await eq(row.debit,row.total_amount);await eq(row.rate,rate);await eq(row.gl_debit,row.gl_credit);await eq(row.gl_foreign_debit,row.gl_foreign_credit);await eq(row.gl_foreign_debit,row.debit);assert.equal(row.tran_number,row.journal_number);return row;}
async function candidate(source,invoice,date='2026-01-15'){await f.assume();return(await f.options(source,date)).invoices.find(row=>Number(row.id)===invoice);}
async function frozenOrigin(source){await f.owner();const jid=source.journalId??source.sourceId;return{
 header:(await f.db.query('select journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,memo,journal_type,total_debit,total_credit,pending_initial_local,pending_initial_foreign from journal where journal_id=$1',[jid])).rows,
 lines:(await f.db.query('select *from journal_line where journal_id=$1 order by journal_line_id',[jid])).rows,
 impacts:(await f.db.query('select *from gl_impact where transaction_id=(select transaction_id from journal where journal_id=$1)order by to_jsonb(gl_impact)::text',[jid])).rows
};}
async function annual(){const ordinary=await f.source();const opening=await f.opening({amountOriginal:'200',rate:'1',currencyId:1});await f.assume();return{ordinary,opening};}

test('current pending wrappers real invoice GL and five protected sequence runtimes compose with exact A06 retirement',async t=>{
 await tx(t);assert.equal(f.currencySnapshotGuard.before.body,'ce6eac1824fd34c7e2010c17e3ec1638');assert.equal(f.currencySnapshotGuard.after.body,'393fd7b9b3182cca2f71948673bcf79b');assert.deepEqual(f.currencySnapshotGuard.after.metadata,f.currencySnapshotGuard.before.metadata);assert.deepEqual(f.currencySnapshotGuard.repeated,f.currencySnapshotGuard.after);assert.equal(f.runtimeBodies.length,5);assert.ok(f.protectedBefore.length>30);
 for(const signature of f.pendingRetired)assert.equal(await f.value("select position('legacy:all'in prosrc)=0 value from pg_proc where oid=$1::regprocedure",[signature]),true);
 assert.equal(await f.contexts(),0);await f.assume();const invoice=await f.invoice({subtotal:'100',taxRate:13});await f.owner();const row=(await f.db.query('select i.total_amount,(select sum(amount)from sales_invoice_line where invoice_id=i.invoice_id)subtotal from invoice i where invoice_id=$1',[invoice])).rows[0];await eq(row.subtotal,100);await eq(row.total_amount,113);
});

for(const mode of[
 {name:'ordinary original currency',opening:false,rate:'520',currencyId:2},
 {name:'ordinary functional currency',opening:false,rate:'1',currencyId:1},
 {name:'opening ACTUAL original currency',opening:true,rate:'520',currencyId:2,periodType:'ACTUAL'},
 {name:'opening ANTERIOR original currency',opening:true,rate:'520',currencyId:2,periodType:'ANTERIOR'}
])test(mode.name+' supports a real partial correction then final billing at its frozen rate',async t=>{
 await tx(t);const source=mode.opening?await f.opening(mode):await f.source(mode),origin=await frozenOrigin(source),invoice=await f.invoice({subtotal:'500',currencyId:mode.currencyId,rate:mode.currencyId===1?1:500});
 if(mode.currencyId!==1){await f.owner();await f.db.exec("insert into exchange_rates(from_currency_id,to_currency_id,effective_date,spot_rate)values(2,1,'2026-01-01',777)");}
 const partial=await calc('round(200*$1::numeric,6)',[mode.rate]);await f.assume();const first=await f.reverse(source,partial);await balanced(first.journalId,mode.rate);
 const remaining=await f.sourceInfo(source);await eq(remaining.balance_foreign,300);await f.assume();const final=await f.reverse(source,remaining.balance_local,{type:'FACTURACION',invoiceId:invoice});const row=await balanced(final.journalId,mode.rate);await eq(row.debit,300);
 const exhausted=await f.sourceInfo(source);await eq(exhausted.balance_local,0);await eq(exhausted.balance_foreign,0);assert.equal(exhausted.reversal_status,'REVERSADO_TOTAL');assert.deepEqual(await frozenOrigin(source),origin);assert.equal(await f.contexts(),0);
});

test('ORIGINAL input converts with frozen historical rate and exposes the current original-currency snapshot',async t=>{
 await tx(t);const source=await f.source(),invoice=await f.invoice({subtotal:'500',currencyId:2,rate:500});await f.assume();const options=await f.options(source);await eq(options.journal.initialOriginal,500);await eq(options.journal.historicalExchangeRate,520);
 const result=await f.reverse(source,'300',{amountCurrency:'ORIGINAL',type:'FACTURACION',invoiceId:invoice});const posted=await balanced(result.journalId,520);await eq(posted.debit,300);await eq(result.amountOriginal,300);await eq(result.remainingOriginal,200);
 await eq((await candidate(source,invoice)).availableInOriginal,200);
});

test('a closed original source period does not rewrite history or prevent a controlled reversal into an open later period',async t=>{
 await tx(t);const source=await f.source(),origin=await frozenOrigin(source);await f.assume();await f.reverse(source,'52000');await f.owner();await f.db.exec('update fiscal_periods set is_closed=true,gl_closed=true where fiscal_period_id=11');
 await f.assume();const result=await f.reverse(source,'52000');await balanced(result.journalId,520);assert.deepEqual(await frozenOrigin(source),origin);
});

for(const opening of[false,true])test((opening?'opening':'ordinary')+' billing uses actual tax-exclusive subtotal and accumulated ceiling atomically',async t=>{
 await tx(t);const source=opening?await f.opening({amountOriginal:'500',rate:'1',currencyId:1}):await f.source({amountOriginal:'500',rate:'1',currencyId:1});const invoice=await f.invoice({subtotal:'100',taxRate:13});
 await atomic(()=>f.reverse(source,101,{type:'FACTURACION',invoiceId:invoice}),'P0001',/subtotal|impuestos/);
 await f.assume();await f.reverse(source,30,{type:'FACTURACION',invoiceId:invoice});await eq((await candidate(source,invoice)).available,70);
 await f.assume();await f.reverse(source,70,{type:'FACTURACION',invoiceId:invoice});await eq((await candidate(source,invoice)).available,0);
 await atomic(()=>f.reverse(source,1,{type:'FACTURACION',invoiceId:invoice}),'P0001',/disponible|subtotal/);
});

test('invoice usage is accumulated across distinct current sources instead of granting the full ceiling to each one',async t=>{
 await tx(t);const a=await f.source({amountOriginal:'100',rate:'1',currencyId:1}),b=await f.source({amountOriginal:'100',rate:'1',currencyId:1}),invoice=await f.invoice({subtotal:'100'});
 await f.assume();await f.reverse(a,60,{type:'FACTURACION',invoiceId:invoice});await eq((await candidate(b,invoice)).available,40);
 await atomic(()=>f.reverse(b,41,{type:'FACTURACION',invoiceId:invoice}),'P0001',/disponible|acumul|subtotal/);
});

test('a same-original-currency invoice may have a different rate while the reversal keeps the source rate and native amount',async t=>{
 await tx(t);const source=await f.source(),invoice=await f.invoice({subtotal:'500',currencyId:2,rate:500});await f.assume();const result=await f.reverse(source,156000,{type:'FACTURACION',invoiceId:invoice});const row=await balanced(result.journalId,520);await eq(row.debit,300);await eq(row.gl_debit,156000);await eq((await candidate(source,invoice)).availableOriginal,200);
});

for(const patch of[{customerId:901},{date:'2025-12-15',fiscalPeriod:11}])test('billing selection rejects '+(patch.customerId?'a different real invoice customer':'a different invoice month')+' without changing financial state',async t=>{
 await tx(t);const source=await f.source(),invoice=await f.invoice(patch);assert.equal(await candidate(source,invoice),undefined);
 await atomic(()=>f.reverse(source,100,{type:'FACTURACION',invoiceId:invoice}),'P0001',/cliente|mes/);
});

test('a stale selected invoice becomes unusable after voiding cancellation or unposting in the current lifecycle guards',async t=>{
 await tx(t);const source=await f.source(),invoice=await f.invoice();assert.ok(await candidate(source,invoice));
 for(const mode of['voided','transaction','journal']){
  await f.owner();await f.db.exec('savepoint lifecycle');
  if(mode==='voided')await f.db.query('update invoice set voided_at=clock_timestamp()where invoice_id=$1',[invoice]);
  if(mode==='transaction')await f.db.query("update status set code='ANULADO'where status_id=(select t.status_id from invoice i join public.\"transaction\"t using(transaction_id)where i.invoice_id=$1)",[invoice]);
  if(mode==='journal')await f.db.query("update journal set status='ANULADO'where journal_id=(select journal_id from invoice where invoice_id=$1)",[invoice]);
  assert.equal(await candidate(source,invoice),undefined);await atomic(()=>f.reverse(source,100,{type:'FACTURACION',invoiceId:invoice}),'55000');
  await f.db.exec('rollback to lifecycle;release lifecycle');
 }
});

test('invalid amounts dates input modes reversal kinds and missing billing references reject before reserving records',async t=>{
 await tx(t);const source=await f.source();
 for(const amount of[0,-1,'NaN','Infinity'])await atomic(()=>f.reverse(source,amount),['22023','P0001','23514'],/monto|importe|v[aá]lid|constraint/i);
 for(const patch of[{reversalDate:null},{reversalDate:'2025-11-01'},{amountCurrency:'OTHER'},{type:'OTHER'},{type:'FACTURACION',invoiceId:null},{errorDescription:'short'}])await atomic(()=>f.reverse(source,1,patch),['22023','P0001'],/fecha|moneda|tipo|factura|descrip|caracter|v[aá]lid/i);
});

for(const opening of[false,true])test((opening?'opening':'ordinary')+' source balance cannot be over-reversed and a rejected request leaves all selected relations unchanged',async t=>{
 await tx(t);const source=opening?await f.opening():await f.source();await atomic(()=>f.reverse(source,260001),'P0001',/saldo|supera|disponible/i);
});

for(const plan of[
 {name:'non-exact rate',rate:'3.333333',amounts:['123.123456','222.222222','300.000001']},
 {name:'high rate negative residual',rate:'4000',sign:-1,amounts:['123456.78996','234567.88996','345678.90996','456789.12996']},
 {name:'high rate positive residual',rate:'4000',sign:1,amounts:['123456.79','234567.89','345678.91','456789.13']}
])test(plan.name+' keeps each legitimate partial at six decimals and consumes exact local and original final residuals',async t=>{
 await tx(t);const source=await f.source({rate:plan.rate}),origin=await frozenOrigin(source);
 for(const amount of plan.amounts){await f.assume();const result=await f.reverse(source,amount);await balanced(result.journalId,plan.rate);await f.owner();assert.equal(await f.value('select abs(reversed_local-round(reversed_foreign*$2::numeric,6))<=.005 value from pending_invoice_reversal where reversal_journal_id=$1',[result.journalId,plan.rate]),true);}
 const remaining=await f.sourceInfo(source);
 if(plan.sign)assert.equal(await f.value('select $4::numeric*($1::numeric-$2::numeric*$3::numeric)>.005 value',[remaining.balance_local,remaining.balance_foreign,plan.rate,plan.sign]),true);
 await f.assume();const last=await f.reverse(source,remaining.balance_local);const posted=await balanced(last.journalId,plan.rate);await eq(posted.debit,remaining.balance_foreign);
 const final=await f.sourceInfo(source);await eq(final.balance_local,0);await eq(final.balance_foreign,0);await eq(final.reversed_foreign,500);await eq(final.reversed_local,await calc('round(500*$1::numeric,6)',[plan.rate]));assert.equal(final.reversal_status,'REVERSADO_TOTAL');assert.deepEqual(await frozenOrigin(source),origin);
});

test('a partially reversed ordinary source header remains frozen instead of allowing a new currency or rate',async t=>{
 await tx(t);const source=await f.source();await f.assume();await f.reverse(source,52000);const before=await f.state();
 await rejected(()=>f.db.query('update journal set exchange_rate=exchange_rate+1,currency_id=1 where journal_id=$1',[source.sourceId]),'P0001',/inmutable|congelad|reversi[oó]n/i);assert.deepEqual(await f.state(),before);
});

test('a controlled reversal freezes source detail and history rows including attempts to alter one historical tolerance leg',async t=>{
 await tx(t);const source=await f.source();await f.assume();await f.reverse(source,52000);let before=await f.state();
 for(const sql of['update journal_line set debit=debit+1 where journal_id=$1','delete from journal_line where journal_id=$1']){await rejected(()=>f.db.query(sql,[source.sourceId]),'P0001',/inmutable|fuente|reversi[oó]n/i);assert.deepEqual(await f.state(),before);}
 await rejected(()=>f.db.query('update pending_invoice_reversal set reversed_local=reversed_local-.01 where source_journal_id=$1',[source.sourceId]),'P0001',/controlad|inmutable|proteg|reversi[oó]n/i);assert.deepEqual(await f.state(),before);
});

test('inconsistent posted opening auxiliary detail is rejected by the actual reversal preflight before any financial change',async t=>{
 await tx(t);const source=await f.opening();await f.owner();const changed=await f.db.query("update opening_pending_invoice_lines set local_debit=local_debit+1 where item_id=$1 and line_role='CONTROL'returning id",[source.openingId]);assert.equal(changed.rows.length,1);
 const before=await f.state();await f.assume();await rejected(()=>f.reverse(source,100),'P0001',/l[ií]neas|inicial|importes|concil/i);assert.deepEqual(await f.state(),before);
});

test('annual preview reconciles actual ordinary and posted opening candidates by currency without any financial write',async t=>{
 await tx(t);await annual();const before=await f.state();await f.assume();const preview=await f.preview();assert.equal(preview.canExecute,true);assert.equal(preview.totals.count,2);await eq(preview.totals.local,260200);assert.deepEqual(new Set(preview.rows.map(row=>row.sourceType)),new Set(['JOURNAL','OPENING']));assert.equal(preview.totals.byCurrency.length,2);assert.ok(preview.rows.every(row=>row.originJournalId));assert.deepEqual(await f.state(),before);
});

test('annual preview and execution reject null non-January and future dates before allocating a run',async t=>{
 await tx(t);for(const date of[null,'2026-01-02','2199-01-01']){await atomic(()=>f.preview(date),'P0001',/enero|futura/);await atomic(()=>f.execute(date),'P0001',/enero|futura/);}
});

test('annual target-period closure GL closure and inactivity keep preview non-executable and execution atomic',async t=>{
 await tx(t);await f.source();
 for(const field of['is_closed','gl_closed','is_inactive']){await f.owner();await f.db.exec('savepoint target_period');await f.db.exec('update fiscal_periods set '+field+'=true where fiscal_period_id=12');await f.assume();assert.equal((await f.preview()).canExecute,false);await atomic(()=>f.execute(),'P0001',/per[ií]odo.*abierto/);await f.db.exec('rollback to target_period;release target_period');}
});

test('annual execution requires its four active account assignments and one available primary book',async t=>{
 await tx(t);await f.source();
 for(const sql of["update account_subsidiaries set is_active=false where account_id=1604 and subsidiary_id=1","update accounting_books set is_active=false where subsidiary_id=1 and is_primary","update accounting_books set is_primary=false where subsidiary_id=1 and is_primary"]){await f.owner();await f.db.exec('savepoint annual_config');await f.db.exec(sql);await f.assume();assert.equal((await f.preview()).canExecute,false);await atomic(()=>f.execute(),'P0001',/cuentas|libro contable/);await f.db.exec('rollback to annual_config;release annual_config');}
});

test('a real reversal since January cutoff blocks retroactive annual execution while preserving both source and reversal',async t=>{
 await tx(t);const source=await f.source();await f.assume();await f.reverse(source,52000);await f.assume();const preview=await f.preview();assert.equal(preview.canExecute,false);assert.ok(preview.issues.some(issue=>/reversiones|enero/i.test(String(issue))));await atomic(()=>f.execute(),'P0001',/reversiones.*enero/i);
});

async function addControlImpact(tid,{debit='520',credit='0',debitForeign='1',creditForeign='0'}={}){
 await f.owner();return f.db.query("insert into gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id)values($1,1601,1,11,(select accounting_book_id from accounting_books where subsidiary_id=1 and is_primary and is_active limit 1),$2,$3,$4,$5,'2025-12-01',2)",[tid,debit,credit,debitForeign,creditForeign]);
}

test('orphan current-control GL without an operational source stops annual reconciliation instead of sealing a difference',async t=>{
 await tx(t);await f.source();await f.owner();const tid=await f.value("insert into public.\"transaction\"(tran_number,tran_date,transaction_type_id,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount,status_id)values('SYN-PENDING-ORPHAN','2025-12-01',1,1,2,520,11,1,1)returning transaction_id value");await addControlImpact(tid);await f.assume();const preview=await f.preview();assert.equal(preview.canExecute,false);assert.ok(preview.reconciliation.some(row=>row.balanced===false));await atomic(()=>f.execute(),'P0001',/Mayor|auxiliar/);
});

test('a source with an extra opposite-side control impact is rejected as mixed instead of treated as an eligible annual candidate',async t=>{
 await tx(t);const source=await f.source();await addControlImpact(source.transactionId,{debit:'0',credit:'520',debitForeign:'0',creditForeign:'1'});await f.assume();const preview=await f.preview();assert.equal(preview.canExecute,false);assert.ok(preview.issues.length>0);await atomic(()=>f.execute(),'P0001',/Mayor|fuente|composici|formato|113003/);
});

test('a balanced but header-mismatched source projection cannot authorize annual reclassification',async t=>{
 await tx(t);const source=await f.source();await f.owner();const changed=await f.db.query('update gl_impact set debit_amount=case when debit_amount>0 then debit_amount+52000 else debit_amount end,credit_amount=case when credit_amount>0 then credit_amount+52000 else credit_amount end,debit_fx=case when debit_fx>0 then debit_fx+100 else debit_fx end,credit_fx=case when credit_fx>0 then credit_fx+100 else credit_fx end where transaction_id=$1 returning transaction_id',[source.transactionId]);assert.equal(changed.rows.length,2);
 await f.assume();assert.equal((await f.preview()).canExecute,false);await atomic(()=>f.execute(),'P0001',/Mayor|fuente|composici|formato|113003/);
});

test('a deliberately incomplete synthetic source with no detail or derived GL fails annual validation without deleting any existing GL',async t=>{
 await tx(t);await f.source({details:false});await f.assume();const preview=await f.preview();assert.equal(preview.canExecute,false);assert.ok(preview.issues.length>0);await atomic(()=>f.execute(),'P0001',/fuente|composici|formato|Mayor|113003/);
});



test('actual annual execution preserves closed origins frozen rates dimensions and a balanced native and local bridge',async t=>{
 await tx(t);const sources=await annual(),ordinaryBefore=await frozenOrigin(sources.ordinary),openingBefore=await frozenOrigin(sources.opening);
 const ordinaryLines=await f.detail(sources.ordinary.journalId);const openingLines=(await f.db.query('select *from opening_pending_invoice_lines where item_id=$1 order by id',[sources.opening.openingId])).rows;
 const dimensions={JOURNAL:{control:ordinaryLines.find(line=>line.account_number==='113003'),counterpart:ordinaryLines.find(line=>line.account_number==='413001')},OPENING:{control:openingLines.find(line=>line.line_role==='CONTROL'),counterpart:openingLines.find(line=>line.line_role==='COUNTERPART')}};
 await f.owner();await f.db.exec('update fiscal_periods set is_closed=true,gl_closed=true where fiscal_period_id=11');await f.assume();const result=await f.execute();assert.equal(result.status,'POSTED');assert.equal(result.itemCount,2);assert.equal(result.journalCount,2);assert.equal(result.alreadyExecuted,false);await eq(result.totalLocal,260200);
 for(const item of result.journals){const row=await balanced(item.journalId,item.rate);await eq(row.debit,await calc('round($1::numeric*2,6)',[item.foreignAmount]));await eq(row.gl_debit,await calc('round($1::numeric*2,6)',[item.localAmount]));assert.match(row.journal_number,/^ASI_RECL_PEN-[0-9]{8}$/);
  const lines=await f.detail(item.journalId);assert.equal(lines.length,4);assert.equal(lines.filter(line=>line.account_number==='413002').length,2);assert.equal(lines.some(line=>line.account_number==='413001'),false);
  for(const line of lines){const original=dimensions[item.sourceType][line.account_number==='413002'?'counterpart':'control'];assert.ok(original);for(const field of['department_id','class_id','location_id','cost_center_id','financial_creditor_id','related_company_id','service_month','service_country_id'])assert.deepEqual(line[field],original[field],field);assert.equal(line.customer_id,900);}
  await eq(await f.value('select sum(debit-credit)::text value from journal_line where journal_id=$1 and account_id=1604',[item.journalId]),0);
  await eq(await f.value('select sum(debit_fx-credit_fx)::text value from gl_impact where transaction_id=$1 and account_id=1604',[row.transaction_id]),0);
 }
 assert.deepEqual(await frozenOrigin(sources.ordinary),ordinaryBefore);assert.deepEqual(await frozenOrigin(sources.opening),openingBefore);assert.equal((await f.sourceInfo(sources.ordinary)).period_type,'ANTERIOR');assert.equal((await f.sourceInfo(sources.opening)).period_type,'ANTERIOR');assert.equal(await f.contexts(),0);
});

test('a successful annual retry returns the same run and journal identities with no additional rows or sequence consumption',async t=>{
 await tx(t);await annual();await f.assume();const first=await f.execute(),before=await f.state();await f.assume();const repeated=await f.execute();assert.equal(repeated.alreadyExecuted,true);assert.equal(repeated.runId,first.runId);assert.deepEqual(repeated.journals,first.journals);assert.deepEqual(await f.state(),before);await f.assume();const preview=await f.preview();assert.equal(preview.alreadyExecuted,true);assert.equal(preview.canExecute,false);
});

test('annual journals transactions detail GL and original sources remain immutable and a linked opening cannot be generically reversed',async t=>{
 await tx(t);const sources=await annual();await f.assume();const result=await f.execute(),jid=result.journals[0].journalId;await f.owner();const tid=await f.value('select transaction_id value from journal where journal_id=$1',[jid]),before=await f.state();
 for(const[sql,args]of[['update journal set memo=\'Synthetic forbidden\'where journal_id=$1',[jid]],['update journal_line set debit=debit+1 where journal_id=$1',[jid]],['update gl_impact set debit_amount=debit_amount+1 where transaction_id=$1',[tid]],['update public."transaction"set total_amount=total_amount+1 where transaction_id=$1',[tid]],['update journal_line set note=\'Synthetic forbidden\'where journal_id=$1',[sources.ordinary.journalId]]]){await rejected(()=>f.db.query(sql,args),'P0001',/inmutable|reclasific|proteg/i);assert.deepEqual(await f.state(),before);}
 await f.assume();await rejected(()=>f.db.query('select public.opening_balance_reverse($1)',[sources.opening.runId]),'P0001',/reclasific|anteriores|pendiente/i);assert.deepEqual(await f.state(),before);
});

test('a posted annual cutoff prevents new retroactive pending sources and current-control ledger residue',async t=>{
 await tx(t);await annual();await f.assume();await f.execute();const before=await f.state();
 await rejected(()=>f.source({reference:'ASI_PEN-SYN-RETROACTIVE'}),'P0001',/corte|anual|reclasific/i);assert.deepEqual(await f.state(),before);
});

for(const kind of['ordinary','opening'])test(kind+' source keeps its actual prior-period route after annual reclassification and permits partial and final controlled reversals',async t=>{
 await tx(t);const sources=await annual();await f.assume();await f.execute();const source=kind==='ordinary'?sources.ordinary:sources.opening,origin=await frozenOrigin(source),invoice=await f.invoice({subtotal:source.amountOriginal,currencyId:source.currencyId,rate:source.currencyId===1?1:500});
 const firstOriginal=await calc('round($1::numeric*.4,6)',[source.amountOriginal]);await f.assume();const first=await f.reverse(source,firstOriginal,{amountCurrency:'ORIGINAL'});assert.equal(first.periodType,'ANTERIOR');await balanced(first.journalId,source.rate);
 const remaining=await f.sourceInfo(source);await f.assume();const final=await f.reverse(source,remaining.balance_local,{type:'FACTURACION',invoiceId:invoice});assert.equal(final.periodType,'ANTERIOR');await balanced(final.journalId,source.rate);const lines=await f.detail(final.journalId);assert.ok(lines.some(line=>line.account_number==='113004'&&Number(line.credit)>0));assert.ok(lines.some(line=>line.account_number==='413002'&&Number(line.debit)>0));assert.equal(lines.some(line=>line.account_number==='113003'||line.account_number==='413001'),false);
 const exhausted=await f.sourceInfo(source);await eq(exhausted.balance_local,0);await eq(exhausted.balance_foreign,0);assert.deepEqual(await frozenOrigin(source),origin);
});

test('the selected role and exact operational permissions govern preview execution and reversals independently of sequence maintenance',async t=>{
 await tx(t);const source=await f.source();await f.assume(1,3);const readOnly=await f.preview();assert.equal(readOnly.canExecute,false);await rejected(()=>f.execute(),'42501');await rejected(()=>f.reverse(source,1),'42501');
 await f.owner();await f.db.exec("delete from role_permissions where role_id=2 and permission_id=(select permission_id from permissions where code='accounting:journal:reverse')");await f.assume(1,2);assert.equal((await f.preview()).canExecute,true);await rejected(()=>f.reverse(source,1),'42501');assert.equal((await f.execute()).status,'POSTED');
 await f.owner();await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='core:number-sequences'");await f.assume();await rejected(()=>f.value('select public.number_sequence_catalog()value'),'42501');const result=await f.reverse(source,520);await balanced(result.journalId,520);assert.equal(await f.contexts(),0);
 await f.owner();await f.db.exec("delete from role_permissions where role_id=1 and permission_id=(select permission_id from permissions where code='accounting:journal:reverse')");await f.assume();await rejected(()=>f.options(source),'42501');await rejected(()=>f.reverse(source,1),'42501');
});

test('native identity device session role and company scope cannot be bypassed through exposed delegates raw history or sequence APIs',async t=>{
 await tx(t);const source=await f.source();
 const attempts=[()=>f.assume(1,1,1,2),async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");},async()=>{await f.assume();await f.db.exec('reset role;update sessions set revoked_at=now()where user_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_roles where user_id=1 and role_id=1');},async()=>{await f.assume();await f.db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');},async()=>{await f.assume();await f.db.exec('reset role;update users set is_active=false where user_id=1');}];
 for(const prepare of attempts){await f.owner();await f.db.exec('savepoint actor');await prepare();const before=await f.state();await f.db.exec('set role authenticated');await rejected(()=>f.preview(),'42501');await rejected(()=>f.reverse(source,1),'42501');assert.deepEqual(await f.state(),before);await f.db.exec('rollback to actor;release actor');}
 await f.assume(1,1,2);assert.deepEqual((await f.preview()).rows,[]);await rejected(()=>f.reverse(source,1),'42501');
 for(const role of['anon','service_role']){await f.owner();await f.db.query("select set_config('request.jwt.claims','{}',false)");await f.db.exec('set role '+role);await rejected(()=>f.preview(),'42501');await rejected(()=>f.execute(),'42501');await rejected(()=>f.reverse(source,1),'42501');}
 await f.assume();for(const sql of["select pending_invoice_private.reverse_pending_invoice_journal(1,'{}')","select pending_invoice_private.pending_invoice_reclassification_execute('2026-01-01')",'delete from pending_invoice_reversal where false','update pending_invoice_reclassification_items set local_amount=local_amount where false','select public.next_transaction_number(61,1)','select *from sequence_security_private.contexts'])await rejected(()=>f.db.query(sql),'42501');
});

test('a late failure after real annual journal GL and sequence work is atomic and a full rollback restores every selected relation',async t=>{
 await f.owner();const baseline=await f.state();let open=false;t.after(async()=>{if(open)await f.db.exec('rollback;reset role');f.boundary.assertClean();});
 await f.db.exec('begin');open=true;await annual();await f.owner();
 await f.db.exec("create function isolated_annual_late_failure()returns trigger language plpgsql as $$begin if(select count(*)from gl_impact where transaction_id=(select transaction_id from journal where journal_id=new.reclassification_journal_id))<>4 or not exists(select 1 from number_sequences where transaction_type_id=62 and subsidiary_id=1 and current_number>0)or not exists(select 1 from sequence_security_private.contexts)then raise exception using errcode='P1769',message='Actual annual posting and capability not reached';end if;raise exception using errcode='P1768',message='Synthetic late annual failure';end$$;create trigger isolated_annual_late_failure after insert on pending_invoice_reclassification_items for each row execute function isolated_annual_late_failure()");
 await atomic(()=>f.execute(),'P1768',/Synthetic late annual failure/);assert.equal(await f.contexts(),0);await f.db.exec('drop trigger isolated_annual_late_failure on pending_invoice_reclassification_items;drop function isolated_annual_late_failure()');await f.assume();assert.equal((await f.execute()).status,'POSTED');assert.notDeepEqual(await f.state(),baseline);
 await f.db.exec('rollback;reset role');open=false;assert.deepEqual(await f.state(),baseline);assert.equal(await f.contexts(),0);
});


test('annual validation uses twice the real frozen local residual instead of re-deriving it from original header and rate',async t=>{
 await tx(t);const source=await f.source({amountOriginal:'500',rate:'4000'}),origin=await frozenOrigin(source);
 for(const amount of['123456.78996','234567.88996']){await f.assume();const reversal=await f.reverse(source,amount,{reversalDate:'2025-12-15'});await balanced(reversal.journalId,4000);await f.owner();assert.equal(await f.value('select abs(reversed_local-round(reversed_foreign*4000,6))<=.005 value from pending_invoice_reversal where reversal_journal_id=$1',[reversal.journalId]),true);}
 const remaining=await f.sourceInfo(source);await eq(remaining.balance_foreign,'410.493831');await eq(remaining.balance_local,'1641975.320080');
 assert.equal(await f.value('select abs($1::numeric-$2::numeric*4000)<=.005 value',[remaining.balance_local,remaining.balance_foreign]),true);
 await f.assume();assert.equal((await f.preview()).canExecute,true);const result=await f.execute();assert.equal(result.journals.length,1);const posted=await balanced(result.journals[0].journalId,4000);
 await eq(posted.debit,'820.987662');await eq(posted.gl_debit,'3283950.640160');
 assert.equal(await f.value('select abs($1::numeric-$2::numeric*4000)>.005 value',[posted.gl_debit,posted.debit]),true);
 assert.deepEqual(await frozenOrigin(source),origin);assert.equal(await f.contexts(),0);
});

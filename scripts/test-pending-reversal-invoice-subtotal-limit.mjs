if(process.argv.length!==2){process.stderr.write('Isolated pending subtotal tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test,before,after}]=await Promise.all([import('node:assert/strict'),import('node:test')]);
const{isolatedPendingSubtotalLimit}=await import('./fixtures/setup-pending-subtotal-limit.mjs');let runtime,db;
before(async()=>{runtime=await isolatedPendingSubtotalLimit();db=runtime.db;});after(async()=>{if(runtime)await runtime.close();});
const amount=(fixture,value,patch={})=>({reversalDate:'2026-10-15',amount:value,type:'FACTURACION',invoiceId:fixture.invoiceId,supports:[],...patch});
const reverse=async(fixture,value,patch={})=>(await db.query('select reverse_pending_invoice_journal($1,$2)value',[fixture.sourceId,amount(fixture,value,patch)])).rows[0].value;
const options=async fixture=>(await db.query("select pending_invoice_reversal_options($1,'2026-10-15')value",[fixture.sourceId])).rows[0].value;
const candidate=async fixture=>{const row=(await options(fixture)).invoices.find(row=>Number(row.id)===fixture.invoiceId);assert.ok(row);return row;};
const near=(a,b)=>assert.ok(Math.abs(Number(a)-Number(b))<.00001,String(a)+' != '+b);
async function tx(t){await db.exec('reset role;begin');t.after(async()=>{await db.exec('rollback;reset role');runtime.boundary.assertClean();});await runtime.assume();}
async function denied(sql,args=[],code='42501',message){await db.exec('savepoint denied');try{await assert.rejects(db.query(sql,args),error=>error.code===code&&(!message||message.test(error.message)));}finally{await db.exec('rollback to savepoint denied;release savepoint denied');}}

for(const opening of[false,true])test((opening?'opening negative-ID':'ordinary positive-ID')+' exposes the real taxed invoice subtotal and rejects subtotal+1 without any financial change',async t=>{
 await tx(t);const fixture=await runtime.createCase({opening}),invoice=await candidate(fixture);near(invoice.subtotal,100);near(invoice.applied,0);near(invoice.available,100);await db.exec('reset role');const row=(await db.query('select total_amount,(select sum(amount)from sales_invoice_line where invoice_id=i.invoice_id)subtotal,(select sum(tax_amount)from sales_invoice_line where invoice_id=i.invoice_id)tax from invoice i where invoice_id=$1',[fixture.invoiceId])).rows[0];near(row.total_amount,113);near(row.subtotal,100);near(row.tax,13);
 const before=await runtime.snapshot();await runtime.assume();await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,101)],'P0001',/supera el subtotal de la factura sin impuestos/);assert.deepEqual(await runtime.snapshot(),before);
});

test('real partial billing reversal leaves70 available and accumulated excess rolls back every financial table',async t=>{
 await tx(t);const fixture=await runtime.createCase(),result=await reverse(fixture,30);assert.ok(result.journalId);const invoice=await candidate(fixture);near(invoice.subtotal,100);near(invoice.applied,30);near(invoice.available,70);near(result.remaining,170);
 const before=await runtime.snapshot();await runtime.assume();await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,71)],'P0001',/disponible/);assert.deepEqual(await runtime.snapshot(),before);
});

test('real reversal keeps historical rate, native journal balance and local GL consistent',async t=>{
 await tx(t);const fixture=await runtime.createCase(),result=await reverse(fixture,30);await db.exec('reset role');const journal=(await db.query('select total_debit,total_credit,exchange_rate from journal where journal_id=$1',[result.journalId])).rows[0],gl=(await db.query('select sum(debit_amount)d,sum(credit_amount)c,sum(debit_fx)df,sum(credit_fx)cf from gl_impact where transaction_id=(select transaction_id from journal where journal_id=$1)',[result.journalId])).rows[0];near(journal.exchange_rate,2);near(journal.total_debit,15);near(journal.total_credit,15);near(gl.d,30);near(gl.c,30);near(gl.df,15);near(gl.cf,15);
});

test('real negative-ID opening reversal keeps one source/history link and70 of the same invoice available',async t=>{
 await tx(t);const fixture=await runtime.createCase({opening:true}),result=await reverse(fixture,30);near(result.remaining,170);near((await candidate(fixture)).available,70);await db.exec('reset role');const rows=(await db.query('select source_journal_id,source_opening_pending_id,reversed_local,reversed_foreign from pending_invoice_reversal where reversal_journal_id=$1',[result.journalId])).rows;assert.equal(rows.length,1);assert.equal(rows[0].source_journal_id,null);assert.equal(Number(rows[0].source_opening_pending_id),-fixture.sourceId);near(rows[0].reversed_local,30);near(rows[0].reversed_foreign,30);
});

test('exact remaining invoice ceiling may be consumed once while the tax-inclusive excess remains unavailable',async t=>{
 await tx(t);const fixture=await runtime.createCase();await reverse(fixture,30);await reverse(fixture,70);const invoice=await candidate(fixture);near(invoice.applied,100);near(invoice.available,0);const before=await runtime.snapshot();await runtime.assume();await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,1)],'P0001',/disponible/);assert.deepEqual(await runtime.snapshot(),before);
});

test('ORIGINAL input follows the frozen source rate and consumes the invoice ceiling in local currency',async t=>{
 await tx(t);const fixture=await runtime.createCase(),result=await reverse(fixture,10,{amountCurrency:'ORIGINAL'});near(result.amountOriginal,10);near(result.remainingOriginal,90);near(result.historicalExchangeRate,2);const invoice=await candidate(fixture);near(invoice.applied,20);near(invoice.available,80);near(invoice.availableInOriginal,40);
});

test('a late history failure rolls back journals, GL, source balance and invoice usage after real posting work',async t=>{
 await tx(t);const fixture=await runtime.createCase();await db.exec("reset role;create function fixture_subtotal_late_failure()returns trigger language plpgsql as $$begin raise exception using errcode='55000',message='Synthetic late history failure';end$$;create trigger fixture_subtotal_late_failure after insert on pending_invoice_reversal for each row execute function fixture_subtotal_late_failure()");const before=await runtime.snapshot();await runtime.assume();await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)],'55000',/Synthetic late history failure/);assert.deepEqual(await runtime.snapshot(),before);
});

test('a different customer or invoice month cannot reuse a valid source or mutate financial state',async t=>{
 await tx(t);for(const patch of[{invoiceCustomerId:901},{invoiceDate:'2026-09-15'}]){await db.exec('savepoint scope_case');const fixture=await runtime.createCase(patch);assert.equal((await options(fixture)).invoices.some(row=>Number(row.id)===fixture.invoiceId),false);const before=await runtime.snapshot();await runtime.assume();await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)],'P0001',/cliente|mes/);assert.deepEqual(await runtime.snapshot(),before);await db.exec('rollback to savepoint scope_case;release savepoint scope_case');await runtime.assume();}
});

test('voided invoice, cancelled transaction and unposted journal fail the current lifecycle guard after stale selection',async t=>{
 await tx(t);const fixture=await runtime.createCase();assert.ok(await candidate(fixture));for(const mode of['voided','transaction','journal']){await db.exec('reset role;savepoint lifecycle');if(mode==='voided')await db.query('update invoice set voided_at=clock_timestamp()where invoice_id=$1',[fixture.invoiceId]);if(mode==='transaction')await db.query("update status set code='ANULADO'where status_id=(select t.status_id from invoice i join public.\"transaction\"t using(transaction_id)where i.invoice_id=$1)",[fixture.invoiceId]);if(mode==='journal')await db.query("update journal set status='ANULADO'where journal_id=(select journal_id from invoice where invoice_id=$1)",[fixture.invoiceId]);await runtime.assume();assert.equal((await options(fixture)).invoices.some(row=>Number(row.id)===fixture.invoiceId),false);const before=await runtime.snapshot();await runtime.assume();await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)],'55000');assert.deepEqual(await runtime.snapshot(),before);await db.exec('rollback to savepoint lifecycle;release savepoint lifecycle');await runtime.assume();}
});

test('permissions in another role cannot authorize reversal options or malformed writes in the selected role',async t=>{
 await tx(t);const fixture=await runtime.createCase();assert.equal((await db.query('select app_is_admin()value')).rows[0].value,false);await runtime.assume(1,3,1);await denied("select pending_invoice_reversal_options($1,'2026-10-15')",[fixture.sourceId]);await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,{amount:'invalid'}]);await db.exec("reset role;delete from role_permissions where role_id=1 and permission_id=(select permission_id from permissions where code='accounting:journal:reverse')");await runtime.assume();await denied("select pending_invoice_reversal_options($1,'2026-10-15')",[fixture.sourceId]);await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)]);
});

test('current registered device, session and selected company bind the reversal source',async t=>{
 await tx(t);const fixture=await runtime.createCase();await db.exec("select set_config('request.headers','{}',false)");await denied("select pending_invoice_reversal_options($1,'2026-10-15')",[fixture.sourceId]);await runtime.assume(1,1,2);await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)]);await runtime.assume(1,1,1,2);await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)]);await db.exec('reset role;update sessions set revoked_at=clock_timestamp()where user_id=1');await runtime.assume();await denied("select pending_invoice_reversal_options($1,'2026-10-15')",[fixture.sourceId]);
});

test('anonymous/service entry access, private delegates and direct history DML stay closed',async t=>{
 await tx(t);const fixture=await runtime.createCase();for(const role of['anon','service_role']){await db.exec('reset role;set role '+role);await denied('select reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,{amount:'invalid'}]);}await runtime.assume();await denied('select pending_invoice_private.reverse_pending_invoice_journal($1,$2)',[fixture.sourceId,amount(fixture,30)]);await denied('delete from pending_invoice_reversal where false');await denied('select sales_invoice_private.cr_exemption_for_line(1,900,current_date,$1)',[{}]);
});

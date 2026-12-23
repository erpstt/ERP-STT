import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated sales invoice numbering tests accept no arguments.\n');process.exit(2);}
const {setupSalesInvoiceNumberIntegrityIsolated}=await import('./fixtures/setup-sales-invoice-number-integrity-isolated.mjs');
let f;
before(async()=>{f=await setupSalesInvoiceNumberIntegrityIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(()=>f.db.exec('rollback;reset role'));}
async function denied(sql,args=[],code='42501'){
 await f.db.exec('savepoint denial');try{await assert.rejects(f.db.query(sql,args),e=>e.code===code);}finally{await f.db.exec('rollback to savepoint denial;release savepoint denial');}
}
const suffix=value=>{const m=/^FAC-([0-9]+)$/.exec(value);assert.ok(m);return BigInt(m[1]);};
const saveSql='select public.save_sales_invoice($1::jsonb,$2) value';
const catalog=()=>f.value('select public.number_sequence_catalog()value');
const catalogRow=async(company=1)=>(await catalog()).find(x=>x.transaction_type_id===41&&x.subsidiary_id===company);
const updateSequence=(row,patch)=>f.value('select public.save_number_sequence($1::jsonb,$2)value',[{_revision:row._revision,...patch},row.sequence_id]);
async function stableDenied(sql,args=[],code='42501'){
 const numbers=await f.numberState(),documents=await f.documents();await f.assume();await denied(sql,args,code);
 assert.deepEqual(await f.numberState(),numbers);assert.deepEqual(await f.documents(),documents);
}
test('numbering composition preserves the real protected invoice writer and original generator bodies',async t=>{
 await tx(t);assert.equal(f.runtimeBodies.length,2);assert.equal(await f.value("select to_regprocedure('public.ensure_sales_invoice_number_sequence(bigint)')is null value"),true);
 assert.equal(await f.value("select to_regprocedure('sales_invoice_private.ensure_sales_invoice_number_sequence(bigint)')is not null value"),true);
 assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);assert.equal((await f.sequence()).current_number,'0');
 await f.assume();const saved=await f.save();const links=await f.linked(saved.invoiceId);assert.equal(links.invoice_number,links.tran_number);assert.equal(links.tran_number,links.journal_number);assert.equal(suffix(links.invoice_number),1n);
});

test('a missing synthetic series is recovered once by the current initializer and used by the real writer',async t=>{
 await tx(t);await f.maintenance(()=>f.db.exec('delete from number_sequences where transaction_type_id=41 and subsidiary_id=1'));
 await f.internal();await f.ensure(1);const first=await f.sequence();assert.equal(first.current_number,'0');assert.equal(first.prefix,'FAC-');assert.equal(first.suffix,null);assert.equal(first.padding_length,8);assert.equal(first.allow_manual_update,false);
 await f.internal();await f.ensure(1);assert.deepEqual(await f.sequence(),first);
 await f.assume();const saved=await f.save();const links=await f.linked(saved.invoiceId);assert.equal(links.invoice_number,'FAC-00000001');assert.equal(links.tran_number,links.invoice_number);assert.equal(links.journal_number,links.invoice_number);assert.equal((await f.sequence()).current_number,'1');assert.equal((await f.numberState()).contexts,0);
});

test('canonical imported invoice transaction and journal maxima advance only the FAC counter and never repair documents',async t=>{
 await tx(t);await f.assume();const id=(await f.save()).invoiceId;const links=await f.linked(id);
 // Synthetic imported history, deliberately different in the three documents.
 await f.db.query("update invoice set invoice_number='FAC-00000107'where invoice_id=$1",[id]);
 await f.db.query("update \"transaction\"set tran_number='FAC-00000123'where transaction_id=$1",[links.transaction_id]);
 await f.db.query("update journal set journal_number='FAC-00000119'where journal_id=$1",[links.journal_id]);
 const imported=await f.documents();await f.internal();await f.ensure(1);assert.equal((await f.sequence()).current_number,'123');assert.deepEqual(await f.documents(),imported);
 await f.internal();assert.equal(await f.allocate(1),'FAC-00000124');const advanced=await f.numberState();await f.internal();await f.ensure(1);assert.deepEqual(await f.numberState(),advanced);assert.deepEqual(await f.documents(),imported);
});

test('custom company series retain prefix suffix padding and counter across repeated initialization',async t=>{
 await tx(t);const custom=await f.sequence(2);
 for(let n=0;n<2;n++){await f.internal(1,1,2);await f.ensure(2);assert.deepEqual(await f.sequence(2),custom);}
 await f.internal(1,1,2);assert.equal(await f.allocate(2),'SYN-CUSTOM-0000000058-Q');
 const advanced=await f.sequence(2);assert.deepEqual({...advanced,current_number:custom.current_number},custom);assert.equal(advanced.current_number,'58');assert.equal((await f.sequence()).current_number,'0');assert.equal((await f.numberState()).contexts,0);
});

test('blank trimmed and mixed-case AUTO tokens produce matching canonical commercial and accounting numbers',async t=>{
 await tx(t);let expected=0n;
 for(const token of['','   ',' auto ','AuTo']){
  await f.assume();const result=await f.save({...f.payload(),invoice_number:token});const links=await f.linked(result.invoiceId);expected++;
  assert.equal(suffix(links.invoice_number),expected);assert.equal(links.tran_number,links.invoice_number);assert.equal(links.journal_number,links.invoice_number);assert.equal(result.transactionNumber,links.tran_number);
  assert.equal(await f.value("select count(*)::int value from journal_line where journal_id=$1 and note='Cuenta por cobrar · AUTO'",[links.journal_id]),0);
  assert.equal((await f.sequence()).current_number,expected.toString());assert.equal((await f.numberState()).contexts,0);
 }
});

test('manual commercial numbers stay distinct while transaction and journal share the real allocated number',async t=>{
 await tx(t);await f.assume();const saved=await f.save({...f.payload(),invoice_number:'SYN-EXTERNAL-A'});const links=await f.linked(saved.invoiceId);
 assert.equal(links.invoice_number,'SYN-EXTERNAL-A');assert.equal(links.tran_number,'FAC-00000001');assert.equal(links.journal_number,links.tran_number);assert.equal(saved.transactionNumber,links.tran_number);assert.equal((await f.sequence()).current_number,'1');assert.equal((await f.numberState()).contexts,0);
});

test('editing preserves commercial and accounting numbers without consuming or recreating a series',async t=>{
 await tx(t);await f.assume();const saved=await f.save({...f.payload(),invoice_number:'SYN-EXTERNAL-EDIT'});const links=await f.linked(saved.invoiceId),first=await f.numberState();
 await f.assume();await f.save({...f.payload(),invoice_number:links.invoice_number,memo:'Synthetic edited once'},saved.invoiceId);assert.deepEqual(await f.linked(saved.invoiceId),links);assert.deepEqual(await f.numberState(),first);
 await f.maintenance(()=>f.db.exec('delete from number_sequences where transaction_type_id=41 and subsidiary_id=1'));const absent=await f.numberState();assert.equal(await f.sequence(),undefined);
 await f.assume();await f.save({...f.payload(),invoice_number:links.invoice_number,memo:'Synthetic edited without a series'},saved.invoiceId);assert.deepEqual(await f.linked(saved.invoiceId),links);assert.deepEqual(await f.numberState(),absent);
});

test('large string counters survive catalog writer and invoice allocation beyond JavaScript safe integer precision',async t=>{
 await tx(t);await f.assume();const row=await catalogRow();const large='9007199254740993';const saved=await updateSequence(row,{current_number:large});assert.equal(saved.current_number,large);
 const invoice=await f.save();const links=await f.linked(invoice.invoiceId);assert.equal(links.invoice_number,'FAC-9007199254740994');assert.equal(links.tran_number,links.invoice_number);assert.equal(links.journal_number,links.invoice_number);assert.equal((await f.sequence()).current_number,'9007199254740994');
 await f.assume();const current=await catalogRow();assert.equal(current.current_number,'9007199254740994');await denied('select public.save_number_sequence($1::jsonb,$2)',[{_revision:current._revision,current_number:9007199254740992},current.sequence_id],'22023');assert.equal((await f.sequence()).current_number,'9007199254740994');
});

test('catalog updates enforce revisions monotonic counters and immutable used formats',async t=>{
 await tx(t);await f.assume();const initial=await catalogRow();await updateSequence(initial,{current_number:'20'});const current=await catalogRow();
 await denied('select public.save_number_sequence($1::jsonb,$2)',[{_revision:initial._revision,current_number:'21'},initial.sequence_id],'55000');
 for(const patch of[{current_number:'19'},{prefix:'SYN-CHANGED-'},{padding_length:9}])await denied('select public.save_number_sequence($1::jsonb,$2)',[{_revision:current._revision,...patch},current.sequence_id],'55000');
 await denied('select public.delete_number_sequence($1,$2)',[current.sequence_id,current._revision],'55000');assert.equal((await f.sequence()).current_number,'20');assert.equal((await f.numberState()).contexts,0);
});

test('raw DML runtime contexts and private generators remain closed to every exposed SQL role',async t=>{
 await tx(t);const baseline=await f.numberState();
 for(const role of['anon','authenticated','service_role']){
  await f.assume();await f.db.exec('reset role;set role '+role);await f.db.query("select set_config('app.sequence_context','runtime',false),set_config('fixture.sequence_context','maintenance',false)");
  for(const sql of['select public.next_transaction_number(41,1)','select sales_invoice_private.ensure_sales_invoice_number_sequence(1)',"select sequence_security_private.enter('runtime')","select sequence_security_private.runtime_transaction_next(41,1)",'update public.number_sequences set current_number=current_number+1','delete from public.number_sequences','truncate public.number_sequences'])await denied(sql);
  await f.owner();for(const signature of['public.next_transaction_number(bigint,bigint)','sales_invoice_private.ensure_sales_invoice_number_sequence(bigint)','sequence_security_private.enter(text)','sequence_security_private.runtime_transaction_next(bigint,bigint)'])assert.equal(await f.value('select has_function_privilege($1,$2,\'EXECUTE\')value',[role,signature]),false);
 }
 // Even the table owner needs an actual backend/transaction capability.
 await f.internal();await denied('update number_sequences set current_number=current_number+1');assert.deepEqual(await f.numberState(),baseline);
});

test('invoice creation needs active sales permissions but does not borrow sequence maintenance rights',async t=>{
 await tx(t);await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='core:number-sequences'");await f.assume();await denied('select public.number_sequence_catalog()');const saved=await f.save();assert.equal((await f.linked(saved.invoiceId)).invoice_number,'FAC-00000001');
 const baseline=await f.numberState(),documents=await f.documents();
 for(const role of[2,3]){await f.assume(1,role);await denied(saveSql,[f.payload(),null]);assert.deepEqual(await f.numberState(),baseline);assert.deepEqual(await f.documents(),documents);}
 await f.db.exec("delete from role_access_matrix where role_id=1 and resource_key='sales:invoices'");await stableDenied(saveSql,[f.payload(),null]);
});

test('native session identity active role device and company boundaries reject before any counter or document write',async t=>{
 await tx(t);const numbers=await f.numberState(),documents=await f.documents();
 const attempts=[
  async()=>{await f.assume(1,1,1,2);},
  async()=>{await f.assume();await f.db.query("select set_config('request.jwt.claims','{}',false)");},
  async()=>{await f.assume();await f.db.exec("reset role;update sessions set revoked_at=now()where user_id=1;set role authenticated");},
  async()=>{await f.assume();await f.db.exec("reset role;delete from user_roles where user_id=1 and role_id=1;set role authenticated");},
  async()=>{await f.assume();await f.db.exec("reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1;set role authenticated");},
  async()=>{await f.assume(1,1,999);},
  async()=>{await f.assume();await f.db.exec("reset role;update users set is_active=false where user_id=1;set role authenticated");}
 ];
 for(const prepare of attempts){await f.owner();await f.db.exec('savepoint invalid_actor');await prepare();await denied(saveSql,[f.payload(),null]);await f.owner();await f.db.exec('rollback to savepoint invalid_actor;release savepoint invalid_actor');assert.deepEqual(await f.numberState(),numbers);assert.deepEqual(await f.documents(),documents);}
 await stableDenied(saveSql,[{...f.payload(),subsidiary_id:2},null]);
});

test('a deliberate failure after reservation rolls the real counter and financial writes back without leaking runtime context',async t=>{
 await tx(t);await f.db.exec(`create function isolated_invoice_number_failure()returns trigger language plpgsql as $$begin
 if not exists(select 1 from number_sequences where transaction_type_id=41 and subsidiary_id=1 and current_number=1)then raise exception using errcode='P1762',message='Synthetic reservation was not reached';end if;
 raise exception using errcode='P1761',message='Synthetic failure after actual allocation';end$$;
 create trigger isolated_invoice_number_failure after insert on invoice for each row execute function isolated_invoice_number_failure();`);
 await stableDenied(saveSql,[f.payload(),null],'P1761');assert.equal((await f.numberState()).contexts,0);
 await f.db.exec('drop trigger isolated_invoice_number_failure on invoice;drop function isolated_invoice_number_failure()');await f.assume();const saved=await f.save();assert.equal((await f.linked(saved.invoiceId)).invoice_number,'FAC-00000001');assert.equal((await f.sequence()).current_number,'1');
});

test('exhausted bigint series reject timestamp fallback and preserve document and counter state',async t=>{
 await tx(t);await f.assume();await updateSequence(await catalogRow(),{current_number:'9223372036854775806'});const saved=await f.save();assert.equal((await f.linked(saved.invoiceId)).invoice_number,'FAC-9223372036854775807');
 await stableDenied(saveSql,[f.payload(),null],'P0001');assert.equal((await f.sequence()).current_number,'9223372036854775807');assert.equal((await f.numberState()).contexts,0);
});

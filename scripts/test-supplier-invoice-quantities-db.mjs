import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedInvoiceQuantityRuntime}=await import('./fixtures/isolated-invoice-quantity-runtime.mjs');
const {beginQuantityCase,assumeQuantityActor,denyQuantitySql,quantityInvoice}=await import('./fixtures/setup-supplier-invoice-quantities.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedInvoiceQuantityRuntime();db=await runtime.createDatabase();});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.value;
const save=(payload=quantityInvoice(),id=null)=>value('select save_supplier_invoice($1,$2) value',[payload,id]);
const line=async id=>(await db.query('select quantity,unit_price,amount,tax_amount,gross_amount from supplier_invoice_line where invoice_id=$1',[id])).rows[0];
async function ledger(id,total){
 await db.exec('reset role');const row=(await db.query('select sum(debit_amount)::float8 debit,sum(credit_amount)::float8 credit from gl_impact where transaction_id=(select transaction_id from supplier_invoice where invoice_id=$1)',[id])).rows[0];
 assert.deepEqual(row,{debit:total,credit:total});await assumeQuantityActor(db);
}
async function proposal(id,amount){
 const rows=(await db.query("select amount_local from activos_fijos_propuestas where transaction_id=(select transaction_id from supplier_invoice where invoice_id=$1) and status='PENDIENTE'",[id])).rows;
 assert.equal(rows.length,1);assert.equal(Number(rows[0].amount_local),amount);
}
test('quantity operator owns an empty CWD and inherits no database, mail or application credentials',()=>{
 assert.equal(process.cwd(),runtime.directory);
 for(const key of Object.keys(process.env))assert.doesNotMatch(key,/^(?:SUPABASE|PGPASSWORD|PGHOST|DATABASE_URL|ERP_TEST_|SMTP_(?!ENABLED))/i);
 assert.equal(process.env.DISABLE_BACKGROUND_JOBS,'true');assert.equal(process.env.EMAIL_NOTIFICATIONS_ENABLED,'false');
});
test('current writer and private normalizer retain real protected receipt, location and deferred-GL boundaries',async t=>{
 await beginQuantityCase(db,t);
 const definition=await value("select pg_get_functiondef('save_supplier_invoice(jsonb,bigint)'::regprocedure) value");
 assert.match(definition,/supplier_invoice_private.assert_write/);assert.match(definition,/public.budget_run/);assert.match(definition,/nexo.defer_journal_gl_sync/);
 assert.equal(await value("select to_regprocedure('public.normalize_supplier_invoice_quantities(jsonb)')::text value"),null);
 assert.ok(await value("select to_regprocedure('supplier_invoice_private.normalize_supplier_invoice_quantities(jsonb)')::text value"));
 for(const role of ['anon','authenticated','service_role']){
  assert.equal(await value("select has_function_privilege($1,'supplier_invoice_private.normalize_supplier_invoice_quantities(jsonb)','execute') value",[role]),false);
  assert.equal(await value("select has_table_privilege($1,'supplier_invoice_line','INSERT,UPDATE,DELETE,TRUNCATE') value",[role]),false);
 }
});
test('real internal normalizer preserves historical amounts and rounds fractional products to six decimals',async t=>{
 await beginQuantityCase(db,t);
 const result=await value('select supplier_invoice_private.normalize_supplier_invoice_quantities($1) value',[{lines:[{quantity:10,unit_price:1500,amount:1},{amount:123.45},{quantity:2.5,unit_price:3.123456}]}]);
 assert.equal(result.lines[0].amount,15000);assert.equal(result.lines[1].quantity,1);assert.equal(result.lines[1].unit_price,123.45);assert.equal(result.lines[2].amount,7.80864);
});
test('real normalizer rejects nonpositive, nonfinite, excessive precision and rounded-zero quantities without bypassing clients',async t=>{
 await beginQuantityCase(db,t);
 for(const bad of [{quantity:0,unit_price:2},{quantity:-1,unit_price:2},{quantity:'NaN',unit_price:2},{quantity:1,unit_price:0},{quantity:'Infinity',unit_price:1},{quantity:1.0000001,unit_price:2},{quantity:1,unit_price:2.0000001},{quantity:0.000001,unit_price:0.000001}])await denyQuantitySql(db,'select supplier_invoice_private.normalize_supplier_invoice_quantities($1)',[{lines:[bad]}],'P0001');
});
test('public save recalculates amount and tax from quantity times price and creates the matching PPE proposal',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const saved=await save();const row=await line(saved.invoiceId);
 assert.equal(Number(row.quantity),10);assert.equal(Number(row.unit_price),1500);assert.equal(Number(row.amount),15000);assert.equal(Number(row.tax_amount),0);assert.equal(Number(row.gross_amount),15000);assert.equal(Number(saved.total),15000);
 await ledger(saved.invoiceId,15000);await proposal(saved.invoiceId,15000);
 assert.equal(await value('select location_id value from supplier_invoice where invoice_id=$1',[saved.invoiceId]),2);
});
test('editing quantity preserves invoice identity while replacing GL and pending proposal amount exactly once',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const saved=await save(),payload=quantityInvoice();payload.lines[0].quantity=2;
 const edited=await save(payload,saved.invoiceId),row=await line(saved.invoiceId);assert.equal(edited.invoiceId,saved.invoiceId);assert.equal(Number(row.quantity),2);assert.equal(Number(row.amount),3000);assert.equal(Number(edited.total),3000);
 assert.equal(await value('select count(*)::int value from supplier_invoice'),1);await ledger(saved.invoiceId,3000);await proposal(saved.invoiceId,3000);
});
test('fractional quantity and price use the rounded server amount in actual invoice, GL and asset proposal',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const payload=quantityInvoice();payload.lines[0]={...payload.lines[0],quantity:2.5,unit_price:3.123456,amount:999};
 const saved=await save(payload);assert.equal(Number((await line(saved.invoiceId)).amount),7.80864);assert.equal(Number(saved.total),7.80864);await ledger(saved.invoiceId,7.80864);await proposal(saved.invoiceId,7.80864);
});
test('amount-only historical payload remains one unit at the original price through the current writer',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const payload=quantityInvoice();delete payload.lines[0].quantity;delete payload.lines[0].unit_price;payload.lines[0].amount=123.45;
 const saved=await save(payload),row=await line(saved.invoiceId);assert.equal(Number(row.quantity),1);assert.equal(Number(row.unit_price),123.45);assert.equal(Number(row.amount),123.45);assert.equal(Number(saved.total),123.45);await ledger(saved.invoiceId,123.45);
});
test('invalid current client values fail atomically before invoice, GL or proposal creation',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);
 for(const bad of [{quantity:0},{quantity:-1},{unit_price:0},{quantity:1.0000001},{unit_price:2.0000001}]){const payload=quantityInvoice();Object.assign(payload.lines[0],bad);await denyQuantitySql(db,'select save_supplier_invoice($1,null)',[payload],'P0001');}
 for(const bad of [{quantity:'NaN'},{unit_price:'Infinity'},{amount:'-Infinity'},{tax_amount:'NaN'}]){const payload=quantityInvoice();Object.assign(payload.lines[0],bad);await denyQuantitySql(db,'select save_supplier_invoice($1,null)',[payload],'22023');}
 assert.equal(await value('select count(*)::int value from supplier_invoice'),0);
});
test('capitalized PPE proposals prevent quantity edits and preserve their original accounting values',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const saved=await save();
 const id=await value("select proposal_id value from activos_fijos_propuestas where transaction_id=(select transaction_id from supplier_invoice where invoice_id=$1) and status='PENDIENTE'",[saved.invoiceId]);
 await db.query('select process_fixed_asset_proposals($1)',[{action:'CAPITALIZE',ids:[id],date:'2026-10-31',name:'Synthetic quantity capitalization',category_id:1,location_id:2}]);
 const payload=quantityInvoice();payload.lines[0].quantity=2;await denyQuantitySql(db,'select save_supplier_invoice($1,$2)',[payload,saved.invoiceId],'55000');
 assert.equal(Number((await line(saved.invoiceId)).amount),15000);await ledger(saved.invoiceId,15000);
});
test('a linked supplier payment prevents quantity edits without altering the prior invoice',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const saved=await save();await db.exec('reset role');await db.query('insert into supplier_payment_application(invoice_id) values($1)',[saved.invoiceId]);await assumeQuantityActor(db);
 const payload=quantityInvoice();payload.lines[0].quantity=2;await denyQuantitySql(db,'select save_supplier_invoice($1,$2)',[payload,saved.invoiceId],'55000');assert.equal(Number((await line(saved.invoiceId)).quantity),10);
});
test('active role needs both matrix and technical permission; reader and unrelated company cannot rewrite quantities',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);const saved=await save();
 for(const context of [[1,2,1],[1,3,1],[2,4,1],[1,5,1],[3,1,2]]){await assumeQuantityActor(db,...context);await denyQuantitySql(db,'select save_supplier_invoice($1,null)',[quantityInvoice()]);await denyQuantitySql(db,'select save_supplier_invoice($1,$2)',[quantityInvoice(),saved.invoiceId]);}
 await assumeQuantityActor(db,1,1,2);assert.equal(await value('select count(*)::int value from supplier_invoice_line'),0);await denyQuantitySql(db,'select save_supplier_invoice($1,$2)',[quantityInvoice(),saved.invoiceId]);
});
test('anonymous and service roles, raw DML and private writer calls cannot bypass quantity validation',async t=>{
 await beginQuantityCase(db,t);
 for(const role of ['anon','service_role']){await db.exec('reset role;set role '+role);await denyQuantitySql(db,'select save_supplier_invoice($1,null)',[quantityInvoice()]);}
 await assumeQuantityActor(db);
 for(const sql of ["insert into supplier_invoice_line default values","update supplier_invoice_line set quantity=999",'delete from supplier_invoice_line','truncate supplier_invoice_line',"select supplier_invoice_private.save_supplier_invoice('{}',null)","select supplier_invoice_private.normalize_supplier_invoice_quantities('{}')"])await denyQuantitySql(db,sql);
});
test('deferred-GL context restores its previous value on successful save and rejected edits',async t=>{
 await beginQuantityCase(db,t);await assumeQuantityActor(db);await db.query("select set_config('nexo.defer_journal_gl_sync','synthetic-prior',true)");
 const saved=await save();assert.equal(await value("select current_setting('nexo.defer_journal_gl_sync',true) value"),'synthetic-prior');
 const payload=quantityInvoice();payload.lines[0].quantity='NaN';await denyQuantitySql(db,'select save_supplier_invoice($1,$2)',[payload,saved.invoiceId],'22023');
 assert.equal(await value("select current_setting('nexo.defer_journal_gl_sync',true) value"),'synthetic-prior');assert.equal(Number((await line(saved.invoiceId)).quantity),10);
});

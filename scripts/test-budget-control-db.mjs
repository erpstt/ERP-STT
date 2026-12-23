import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedBudgetControlRuntime}=await import('./fixtures/isolated-budget-control-runtime.mjs');
let runtime,db;
before(async()=>{runtime=await isolatedBudgetControlRuntime();db=await runtime.createDatabase();});
after(async()=>{if(runtime)await runtime.close();});
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.value;
const call=(name,payload)=>value('select '+name+'($1) value',[payload]);
async function assume(user=1,role=1,company=1){
 await db.exec('reset role');
 await db.query("insert into user_role_sessions values('p176-budget',$1,$2) on conflict(session_id)do update set user_id=$1,role_id=$2",[user,role]);
 await db.query("insert into user_company_sessions values('p176-budget',$1,$2) on conflict(session_id)do update set user_id=$1,subsidiary_id=$2",[user,company]);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-'+String(user).padStart(12,'0'),session_id:'p176-budget'})]);
 await db.exec('set role authenticated');
}
async function denied(sql,params=[],code='42501'){
 await db.exec('savepoint expected_denial');
 try{await assert.rejects(db.query(sql,params),error=>error.code===code);}
 finally{await db.exec('rollback to savepoint expected_denial;release savepoint expected_denial');}
}
const date='2026-10-31',month='2026-10',account=2603,product=901;
const poHeader={type:'ORDER',date,supplier_id:10,currency_id:1,rate:1,period_id:10,location_id:1,status:'BORRADOR'};
const poLine={product_id:product,account_id:account,department_id:21,quantity:1,unit_cost:60,tax_code_id:1,tax_rate:13};
const poPayload=(amount=60)=>({...poHeader,lines:[{...poLine,unit_cost:amount}]});
const savePo=(payload,id=null)=>value('select save_purchase_document($1,$2) value',[payload,id]);
const report=id=>call('budget_report',{id});
const target=async id=>(await report(id)).rows.find(row=>Number(row.account_id)===account&&String(row.month).startsWith(month));
async function approvedBudget(control='HARD_LOCK'){
 await db.exec('reset role');
 await db.query('update chart_accounts set account_group_id=(select account_group_id from chart_accounts where account_id=203) where account_id=$1',[account]);
 await db.query('insert into products(product_id,item_code,display_name,purchase_cost,purchase_account_id,tax_code_id,is_active,product_usage)values($1,$2,$3,10,$4,1,true,$5)',[product,'SYN-BUDGET','Synthetic budget product',account,'Compra']);
 await db.query('insert into product_subsidiaries values($1,1,true)',[product]);
 await assume();
 const options=await value('select budget_options() value');assert.equal(options.permissions.manage,true);
 const header=await call('budget_save_header',{year:2026,name:'Synthetic isolated annual budget',control});
 const lines=options.accounts.filter(item=>header.categorias.includes(item.category)).flatMap(item=>Array.from({length:12},(_,index)=>({accountId:item.id,month:'2026-'+String(index+1).padStart(2,'0'),amount:'1000000'})));
 const saved=await call('budget_save_lines',{id:header.id,revision:header.revision,lines});
 const baseline=await target(header.id);assert.ok(baseline);
 lines.find(line=>Number(line.accountId)===account&&line.month===month).amount=String(Number(baseline.committed)+Number(baseline.executed)+100);
 const final=await call('budget_save_lines',{id:header.id,revision:saved.revision,lines});
 const approved=await call('budget_header_action',{id:header.id,revision:final.revision,action:'approve'});
 assert.equal(approved.estado,'APROBADO');assert.equal(Number((await target(header.id)).available),100);
 return approved;
}
async function approvedOrder(payload){
 const order=await savePo(payload),workflow=await value("select wf_start_entity('PURCHASE_ORDER',$1,$2) value",[order.id,{amount:0,forged:'Synthetic untrusted context'}]);
 await assume(2,4);const done=await value("select wf_act($1,'APROBAR',null,null) value",[workflow.id]);assert.equal(done.status,'APROBADO');
 await assume();return value('select purchase_document_detail($1) value',[order.id]);
}

test('budget operator uses an empty owned CWD, sanitized environment and in-memory PostgreSQL',async()=>{
 assert.equal(process.cwd(),runtime.directory);
 for(const key of Object.keys(process.env))assert.doesNotMatch(key,/^(?:SUPABASE|PGPASSWORD|PGHOST|DATABASE_URL|ERP_TEST_|SMTP_(?!ENABLED))/i);
 assert.equal(process.env.EMAIL_NOTIFICATIONS_ENABLED,'false');assert.equal(process.env.DISABLE_BACKGROUND_JOBS,'true');
 assert.equal(await value('select current_database() value'),'postgres');runtime.assertClean();
});

test('current protected budget, purchase and invoice entrypoints retain their private permission boundaries',async t=>{
 await tx(t);
 for(const signature of ['budget_options()','budget_save_header(jsonb)','budget_save_lines(jsonb)','budget_header_action(jsonb)','budget_report(jsonb)','budget_transfer_request(jsonb)','budget_override_action(jsonb)','budget_check_availability(jsonb)']){
  assert.equal(await value("select has_function_privilege('authenticated',$1,'EXECUTE') value",['public.'+signature]),true);
  for(const role of ['anon','service_role'])assert.equal(await value("select has_function_privilege($1,$2,'EXECUTE') value",[role,'public.'+signature]),false);
 }
 const definitions=(await db.query("select p.proname,p.prosrc,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname in('save_purchase_document','save_supplier_invoice','budget_run')")).rows;
 assert.match(definitions.find(row=>row.proname==='budget_run').prosrc,/purchase_order_private\.prepare/);
 assert.match(definitions.find(row=>row.proname==='budget_run').prosrc,/supplier_invoice_private\.assert_write/);
 const invoice=definitions.find(row=>row.proname==='save_supplier_invoice');
 assert.match(invoice.prosrc,/supplier_invoice_private\.assert_write/);assert.match(invoice.prosrc,/public\.budget_run/);assert.match(invoice.prosrc,/nexo\.defer_journal_gl_sync/);
 assert.deepEqual(invoice.proconfig,['search_path=pg_catalog, public, pg_temp']);
 await assume();
 for(const table of ['presupuestos_encabezado','presupuestos_lineas','presupuestos_modificaciones','budget_overrides','budget_events','budget','budget_line'])await denied('delete from '+table);
 await denied("select budget_private.budget_save_header('{}')");await denied("select budget_run('ORD_COM','{}',null)");
});

test('real matrix options, revisioned edits, report and approval remain available within the active company',async t=>{
 await tx(t);const budget=await approvedBudget();
 const current=await report(budget.id);assert.equal(current.header.id,budget.id);
 assert.ok(current.rows.some(row=>Number(row.initial)===100));assert.equal(current.actions.canEdit,false);
 assert.equal((await call('budget_check_availability',{id_subsidiaria:1,id_cuenta_contable:account,periodo:month,monto:1})).controlActivo,true);
 await denied('select budget_header_action($1)',[{id:budget.id,revision:0,action:'close'}],'55000');
 await assume(1,1,2);await denied('select budget_report($1)',[{id:budget.id}]);
});

test('HARD_LOCK rolls back an overspend and an authorized edit releases only its prior reservation',async t=>{
 await tx(t);const budget=await approvedBudget();
 const order=await savePo(poPayload(60));assert.ok(order.id);assert.equal(Number((await target(budget.id)).available),40);
 await denied('select save_purchase_document($1,null)',[poPayload(50)],'PT422');
 assert.equal(Number((await target(budget.id)).available),40);
 const edited=await savePo(poPayload(20),order.id);assert.equal(edited.id,order.id);assert.equal(Number((await target(budget.id)).available),80);
 assert.equal(Number(await value("select count(*)::int value from purchase_document where document_type='ORDER'")),1);
});

test('SOFT_LOCK creates no document until another authorized person approves; application is requester-only and one-time',async t=>{
 await tx(t);const budget=await approvedBudget('SOFT_LOCK');await savePo(poPayload(20));
 const pending=await savePo(poPayload(100));assert.equal(pending.budgetPending,true);assert.equal(Number((await target(budget.id)).available),80);
 assert.equal(Number(await value("select count(*)::int value from purchase_document where document_type='ORDER'")),1);
 await denied('select budget_override_action($1)',[{id:pending.budgetRequestId,action:'approve',reason:'Synthetic independent financial review'}],'P0001');
 await assume(1,3);await denied('select budget_override_action($1)',[{id:pending.budgetRequestId,action:'approve',reason:'Synthetic independent financial review'}]);
 await assume(2,4);await call('budget_override_action',{id:pending.budgetRequestId,action:'approve',reason:'Synthetic independent financial review'});
 await denied('select budget_override_action($1)',[{id:pending.budgetRequestId,action:'apply'}],'P0001');
 await assume();const applied=await call('budget_override_action',{id:pending.budgetRequestId,action:'apply'});assert.ok(applied.id);
 assert.equal(Number((await target(budget.id)).available),-20);
 await denied('select budget_override_action($1)',[{id:pending.budgetRequestId,action:'apply'}],'P0001');
 await db.exec('reset role');assert.equal(await value('select status value from budget_overrides where id=$1',[pending.budgetRequestId]),'CONSUMIDO');
});

test('WARNING preserves the purchase and reports a deviation instead of creating an approval request',async t=>{
 await tx(t);const budget=await approvedBudget('WARNING'),saved=await savePo(poPayload(121));
 assert.ok(saved.id);assert.equal(saved.budgetWarnings.length,1);assert.equal(saved.budgetPending,undefined);
 assert.equal(Number((await target(budget.id)).available),-21);
 assert.equal(Number(await value("select count(*)::int value from budget_events where event='DESVIACION'")),1);
 assert.equal(Number(await value('select count(*)::int value from budget_overrides')),0);
});

test('pending transfers do not alter availability; assigned approval applies a zero-sum change exactly once',async t=>{
 await tx(t);const budget=await approvedBudget('WARNING');await savePo(poPayload(121));
 const rows=(await report(budget.id)).rows,destination=await target(budget.id),source=rows.find(row=>Number(row.account_id)===account&&String(row.month).startsWith('2026-01'));
 const transfer=await call('budget_transfer_request',{type:'TRASLADO',sourceId:source.line_id,destinationId:destination.line_id,amount:30,reason:'Synthetic independently approved budget transfer'});
 const workflow=(await report(budget.id)).transfers.find(row=>row.id===transfer.id).workflowId;
 assert.ok(workflow);assert.equal(Number((await target(budget.id)).available),-21);
 await denied("select wf_act($1,'APROBAR',null,null)",[workflow]);
 await assume(2,4);assert.equal((await value("select wf_act($1,'APROBAR',null,null) value",[workflow])).status,'APROBADO');
 await denied("select wf_act($1,'APROBAR',null,null)",[workflow],'55000');
 await assume();const final=await report(budget.id),sourceAfter=final.rows.find(row=>row.line_id===source.line_id);
 assert.equal(Number((await target(budget.id)).available),9);assert.equal(Number(sourceAfter.available),Number(source.available)-30);
 assert.equal(sourceAfter.initial,source.initial);assert.equal((await target(budget.id)).initial,destination.initial);
 await db.exec('reset role');assert.equal(Number(await value('select sum(monto_modificaciones) value from presupuestos_lineas where id_presupuesto_encabezado=$1',[budget.id])),0);
});

test('transfer fingerprint and callback restrictions remain authoritative before any amount is moved',async t=>{
 await tx(t);const budget=await approvedBudget(),rows=(await report(budget.id)).rows,source=rows.find(row=>Number(row.account_id)===account&&String(row.month).startsWith('2026-01')),destination=await target(budget.id);
 const transfer=await call('budget_transfer_request',{type:'TRASLADO',sourceId:source.line_id,destinationId:destination.line_id,amount:30,reason:'Synthetic protected budget transfer'});
 const workflow=(await report(budget.id)).transfers.find(row=>row.id===transfer.id).workflowId;
 await denied("select budget_transfer_finish($1,'APROBADO')",[transfer.id]);
 await db.exec('reset role');await db.query('update presupuestos_modificaciones set monto_solicitado=31 where id=$1',[transfer.id]);
 await assume(2,4);await denied("select wf_act($1,'APROBAR',null,null)",[workflow],'55000');
 await assume();assert.equal(Number((await target(budget.id)).available),100);
});

test('approved purchase, partial receipt and real invoice replace reservation with execution without double counting',async t=>{
 await tx(t);const budget=await approvedBudget();
 const order=await approvedOrder({...poHeader,lines:[{...poLine,quantity:6,unit_cost:10}]});
 const before=await target(budget.id);assert.equal(Number(before.committed),60);assert.equal(Number(before.executed),0);assert.equal(Number(before.available),40);
 const receipt=await savePo({...poHeader,type:'RECEIPT',status:'RECIBIDO',operationId:'20000000-0000-4000-8000-000000000176',source_id:order.header.document_id,lines:[{...poLine,quantity:1,unit_cost:10,source_line_id:order.lines[0].line_id}]});
 const previous=await value("select current_setting('nexo.defer_journal_gl_sync',true) value");
 const invoice=await value('select save_supplier_invoice($1,null) value',[{invoice_number:'SYN-P176-BUDGET-INVOICE',invoice_type:'Factura estándar',supplier_id:10,payment_term_id:1,invoice_date:date,fiscal_period_id:10,currency_id:1,exchange_rate:1,purchase_receipt_document_id:receipt.id,memo:'Synthetic isolated budget invoice',lines:[{account_id:account,quantity:1,unit_price:10,tax_code_id:1,tax_rate:13,department_id:21}]}]);
 assert.ok(invoice.invoiceId);const final=await target(budget.id);
 assert.equal(Number(final.available),40);assert.equal(Number(final.committed),50);assert.equal(Number(final.executed),10);
 assert.equal(await value("select current_setting('nexo.defer_journal_gl_sync',true) value"),previous??'');
 await db.exec('reset role');const gl=(await db.query('select sum(debit_amount)::float8 debit,sum(credit_amount)::float8 credit from gl_impact where transaction_id=(select transaction_id from supplier_invoice where invoice_id=$1)',[invoice.invoiceId])).rows[0];
 assert.deepEqual(gl,{debit:11.3,credit:11.3});assert.equal(Number(await value('select count(*)::int value from stock_movements')),1);
});

test('invoice validation errors restore the protected wrapper context and do not create partial financial records',async t=>{
 await tx(t);await approvedBudget();await db.query("select set_config('nexo.defer_journal_gl_sync','synthetic-prior',true)");
 const invoice={invoice_number:'SYN-P176-INVALID',invoice_type:'Factura estándar',supplier_id:10,payment_term_id:1,invoice_date:date,fiscal_period_id:10,currency_id:1,exchange_rate:1,lines:[{account_id:account,quantity:1,unit_price:'NaN',tax_code_id:1,tax_rate:13,department_id:21}]};
 await denied('select save_supplier_invoice($1,null)',[invoice],'22023');assert.equal(await value("select current_setting('nexo.defer_journal_gl_sync',true) value"),'synthetic-prior');
 assert.equal(Number(await value('select count(*)::int value from supplier_invoice')),0);
});

test('technical permission in another role, missing identity, anonymous and service roles cannot borrow budget access',async t=>{
 await tx(t);const budget=await approvedBudget();await assume(1,3);
 assert.equal((await report(budget.id)).actions.canEdit,false);await denied('select budget_save_header($1)',[{year:2026,name:'Synthetic forbidden',control:'WARNING'}]);
 await denied('select save_purchase_document($1,null)',[poPayload(1)]);
 await assume(1,99);await denied('select budget_options()');
 for(const role of ['anon','service_role']){
  await db.exec('reset role;set role '+role);await denied('select budget_options()');await denied('select budget_report($1)',[{id:budget.id}]);
 }
 await db.exec("reset role;select set_config('request.jwt.claims','{}',false);set role authenticated");await denied('select budget_options()');
});

test('matrix revisions, explicit account assignment, finite amounts and unavailable workflows fail closed',async t=>{
 await tx(t);await assume();const draft=await call('budget_save_header',{year:2027,name:'Synthetic guarded draft',control:'HARD_LOCK'});
 for(const amount of ['NaN','Infinity',-1])await denied('select budget_save_lines($1)',[{id:draft.id,revision:draft.revision,lines:[{accountId:account,month:'2027-01',amount}]}],'22023');
 await db.exec('reset role');await db.query('delete from account_subsidiaries where account_id=$1',[account]);await assume();
 await denied('select budget_save_lines($1)',[{id:draft.id,revision:draft.revision,lines:[{accountId:account,month:'2027-01',amount:1}]}],'P0001');
 await db.exec('reset role');await db.query('insert into account_subsidiaries values($1,1,true)',[account]);await assume();
 const saved=await call('budget_save_lines',{id:draft.id,revision:draft.revision,lines:[{accountId:account,month:'2027-01',amount:100}]});
 await denied('select budget_header_action($1)',[{id:draft.id,revision:draft.revision,action:'approve'}],'55000');
 await call('budget_header_action',{id:draft.id,revision:saved.revision,action:'approve'});
 const line=(await report(draft.id)).rows.find(row=>row.line_id);
 await db.exec("reset role;update wf_workflows set estado_activo=false where entity_type='BUDGET_TRANSFER'");await assume();
 await denied('select budget_transfer_request($1)',[{type:'ADICION',destinationId:line.line_id,amount:1,reason:'Synthetic financial addition'}],'55000');
});

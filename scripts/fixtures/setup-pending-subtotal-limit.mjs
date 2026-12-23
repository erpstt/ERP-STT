import assert from'node:assert/strict';
import{readFile,lstat,realpath}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import{isolatedBudgetControlRuntime}from'./isolated-budget-control-runtime.mjs';
const read=async p=>{const url=new URL(p,import.meta.url),file=fileURLToPath(url),info=await lstat(file);assert.ok(info.isFile()&&!info.isSymbolicLink());assert.equal(await realpath(file),file);return(await readFile(url,'utf8')).replace(/\r\n/g,'\n');};
const migration=name=>read('../../supabase/migrations/'+name);

async function installCurrentNonCrTaxEngines(db){
 const sql=await migration('20261218145050_cr_sales_invoice_exemptions.sql');
 // Actual Dec18 arithmetic and GL deltas, without unrelated FE context APIs.
 // Synthetic country XX follows the real non-CR early-return branch.
 await db.exec('alter table sales_invoice_line add column cr_tax_snapshot jsonb;alter table journal_line add column sales_tax_net numeric(24,6)check(sales_tax_net>=0 and sales_tax_net::text not in(\'NaN\',\'Infinity\',\'-Infinity\'))');
 const helper=sql.match(/create function sales_invoice_private\.cr_exemption_for_line\([\s\S]*?end\$\$;/)?.[0];assert.ok(helper);await db.exec(helper);await db.exec('revoke all on function sales_invoice_private.cr_exemption_for_line(bigint,bigint,date,jsonb)from public,anon,authenticated,service_role');
 const patch=sql.match(/do \$patch\$[\s\S]*?end \$patch\$;/)?.[0],stop=patch?.indexOf(" d:=pg_get_functiondef('public.sales_invoice_context(bigint,text)'::regprocedure);");assert.ok(patch&&stop>0);await db.exec(patch.slice(0,stop)+'end $patch$;');
}

export async function isolatedPendingSubtotalLimit(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const[{PGlite},{setupPendingInvoiceSecurity},{installAccessAdminSecurity},{installSessionBoundarySecurity},{assumeSecurityUser}]=await Promise.all([import('@electric-sql/pglite'),import('./setup-pending-invoice-security.mjs'),import('./setup-access-admin-security.mjs'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')]);
  db=new PGlite();await setupPendingInvoiceSecurity(db);
  await db.exec(await migration('20261203162822_pending_invoice_original_currency.sql'));
  await db.exec('alter table invoice add column if not exists voided_at timestamptz');await db.exec(await migration('20261218184644_pending_invoice_exclude_voided.sql'));
  await installCurrentNonCrTaxEngines(db);
  await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);await db.exec(await read('./consolidation-internal-gate-current.sql'));
  await db.exec("delete from role_access_matrix where resource_key='legacy:all';alter table role_access_matrix add constraint pending_subtotal_no_legacy check(resource_key<>'legacy:all');update subsidiaries set name='Synthetic pending company '||subsidiary_id;update countries set name='Synthetic non-CR country',country_code_iso2='XX';update tax_types set applies_to='Ambos'where tax_type_id=1;insert into customers(customer_id,company_name,email,payment_term_id,tax_id)values(901,'Synthetic unrelated customer','unrelated@example.invalid',1,'SYN-OTHER-CUSTOMER');insert into entity_subsidiaries(customer_id,subsidiary_id)values(901,1)");
  const assume=(...args)=>assumeSecurityUser(db,...args);
  return{db,boundary,assume,async createCase({opening=false,invoiceCustomerId=900,invoiceDate='2026-10-15'}={}){
   await assume();let sourceId;
   if(opening){
    const dimensions={department:'ID:21',costCenter:'ID:1900'},rows=[{sourceType:'GL',sourceRow:1,account:'113003',currency:'USD',debit:'200',credit:'0',debitFx:'200',creditFx:'0'},{sourceType:'GL',sourceRow:2,account:'413001',currency:'USD',debit:'0',credit:'200',debitFx:'0',creditFx:'200',...dimensions}],lines=rows.map((r,index)=>({...r,isControlLine:index===0,sourceRow:index+2})),payload={expectedSubsidiaryId:1,openingDate:'2026-09-30',loadType:'MID_YEAR',transitionAccountId:501,rows,assets:[],banks:[],pending:[{reference:'PEN-SYN-SUBTOTAL',periodType:'ACTUAL',originDate:'2026-09-01',entityTaxId:'SYN-CUSTOMER',currency:'USD',exchangeRate:'1',serviceMonth:'2026-09',serviceCountry:'ID:1',lines}]};
    const run=(await db.query('select opening_balance_validate($1)value',[payload])).rows[0].value;await db.query('select opening_balance_post($1)',[run.run.id]);await db.exec('reset role');const item=(await db.query('select id from opening_pending_invoice_items where run_id=$1',[run.run.id])).rows[0];assert.ok(item?.id);sourceId=-Number(item.id);
   }else{
    await db.exec('reset role');const j=(await db.query("insert into journal(journal_number,journal_date,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,journal_type,total_debit,total_credit,status,pending_initial_local,pending_initial_foreign,pending_balance_local,pending_balance_foreign,pending_reversed_local,pending_reversed_foreign,pending_period_type,reversal_status)values('ASI_PEN-SYN-SUBTOTAL','2026-09-30',1,2,10,2,'Asientos Pendientes de Facturar',100,100,'CONTABILIZADO',200,100,200,100,0,0,'ACTUAL','PENDIENTE')returning journal_id,transaction_id")).rows[0];
    await db.query("insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,customer_id,entity_type,service_month,service_country_id,original_currency_id,historical_exchange_rate)values($1,1601,100,0,100,0,900,'Cliente','2026-09',1,2,2),($1,403,0,100,0,100,900,'Cliente','2026-09',1,2,2)",[j.journal_id]);
    // Invoke the actual installed projection, never a synthetic GL writer.
    await db.query('select sync_journal_gl_impacts($1)',[j.journal_id]);sourceId=Number(j.journal_id);
   }
   await assume();const payload={invoice_number:'AUTO',customer_id:invoiceCustomerId,payment_term_id:1,invoice_date:invoiceDate,fiscal_period_id:10,currency_id:1,exchange_rate:1,memo:'Synthetic taxed subtotal invoice',lines:[{product_id:1,quantity:1,unit_price:100,tax_code_id:1,tax_rate:13,service_country_id:1,service_month:invoiceDate.slice(0,7)}],supports:[]};
   const sale=(await db.query('select save_sales_invoice($1,null)value',[payload])).rows[0].value;assert.ok(sale?.invoiceId);return{sourceId,invoiceId:Number(sale.invoiceId),sourceRate:opening?1:2,initialLocal:200};
  },async snapshot(){await db.exec('reset role');const result={};for(const table of['journal','journal_line','gl_impact','transaction','pending_invoice_reversal','invoice','sales_invoice_line'])result[table]=(await db.query('select count(*)::int n,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from public."'+table+'"t')).rows[0];return result;},async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

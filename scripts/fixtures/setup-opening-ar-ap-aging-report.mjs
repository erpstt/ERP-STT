import assert from 'node:assert/strict';
import{readFile,lstat,realpath}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import{isolatedBudgetControlRuntime}from'./isolated-budget-control-runtime.mjs';
const source=async p=>{const url=new URL(p,import.meta.url),file=fileURLToPath(url),info=await lstat(file);assert.ok(info.isFile()&&!info.isSymbolicLink());assert.equal(await realpath(file),file);return(await readFile(url,'utf8')).replace(/\r\n/g,'\n');};
function currentDefinition(sql,name){const marker='CREATE OR REPLACE FUNCTION '+name+'(',start=sql.indexOf(marker),end=sql.indexOf('$function$;',start);assert.ok(start>=0&&end>start&&sql.indexOf(marker,start+marker.length)===-1);return sql.slice(start,end+'$function$;'.length);}

export async function isolatedOpeningAgingReport(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const{setupPayablesAgingInvoiceType,assumeSecurityUser}=await import('./setup-payables-aging-invoice-type.mjs');
  ({db}=await setupPayablesAgingInvoiceType({seed:false}));
  // Reuse real current engines and private-delivery transforms. Never replay
  // the historical opening migration over a strengthened public entry.
  await db.exec('alter table invoice add column receivable_account_id bigint,add column is_opening_balance boolean default false,add column opening_run_id bigint');
  await db.exec('begin');try{await db.exec(await source('../../supabase/migrations/20261202223512_aging_receivable_control_accounts.sql'));await db.exec('commit');}catch(error){await db.exec('rollback');throw error;}
  await db.exec(await source('./consolidation-internal-gate-current.sql'));
  const perReport=await source('../report-role-permissions.sql'),helper=perReport.match(/create or replace function report_access_private\.enter\([\s\S]*?end \$\$;/)?.[0];assert.ok(helper);
  await db.exec('create schema report_access_private;revoke all on schema report_access_private from public,anon,authenticated,service_role');await db.exec(helper);await db.exec('revoke all on function report_access_private.enter(text)from public,anon,authenticated,service_role');
  await db.exec(currentDefinition(perReport,'public.run_aging_report'));
  await db.exec("insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)select r,k,true,false,false,false from unnest(array[1,3])r cross join unnest(array['reports:receivables-aging','reports:payables-aging'])k");
  await seedReadModel(db);
  return{db,boundary,opening:{id:155,subsidiaryId:1,date:'2026-10-01',arCount:55,apCount:4},assume:(...args)=>assumeSecurityUser(db,...args),async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

async function seedReadModel(db){
 await db.exec(`
 update subsidiaries set name='Synthetic opening company '||subsidiary_id;
 create table opening_balance_runs(id bigint primary key,subsidiary_id bigint,opening_date date,status text);
 insert into opening_balance_runs values(155,1,'2026-10-01','POSTED');
 insert into customers values(50,'SYN-OPEN-AR','SYN-AR','Synthetic opening customer',null),(60,'SYN-ORD-AR','SYN-ORD-AR','Synthetic ordinary customer',null),(70,'SYN-OTHER-AR','SYN-OTHER-AR','Synthetic other company customer',null);
 insert into suppliers values(10,'SYN-OPEN-AP','SYN-AP','Synthetic opening supplier','SYNTHETIC'),(20,'SYN-ORD-AP','SYN-ORD-AP','Synthetic ordinary supplier','SYNTHETIC'),(30,'SYN-OTHER-AP','SYN-OTHER-AP','Synthetic other company supplier','SYNTHETIC');
 insert into "transaction" values(8000,1,'SYN-SHARED-OPENING','2026-10-01',1,1,null,null);
 insert into journal values(9000,8000,1,'SYN-SHARED-OPENING','2026-10-01');
 insert into invoice(invoice_id,invoice_number,customer_id,subsidiary_id,transaction_id,journal_id,invoice_date,due_date,currency_id,exchange_rate,total_amount,receivable_amount,receivable_account_id,is_opening_balance,opening_run_id,opening_balance_line_id)
 select 1000+n,'SYN-OPEN-AR-'||lpad(n::text,3,'0'),50,1,null,9000,date'2026-06-01'+n%50,date'2026-06-01'+n%50+30,case when n%5=0 then 1 else 2 end,case when n%5=0 then 1 else 2+(n%5)*0.25 end,100+n,100+n,401,true,155,10000+n from generate_series(1,55)n;
 insert into supplier_invoice(invoice_id,invoice_number,invoice_type,supplier_id,subsidiary_id,transaction_id,journal_id,invoice_date,due_date,currency_id,exchange_rate,total_amount,payable_amount,payable_account_id,is_opening_balance,opening_run_id,opening_balance_line_id)
 select 2000+n,'SYN-OPEN-AP-'||n,case when n%2=0 then 'Factura Expense'else'Factura estándar'end,10,1,null,9000,date'2026-07-01'+n,date'2026-08-01'+n,case when n%2=0 then 1 else 2 end,case when n%2=0 then 1 else 2.5 end,200+n*25,200+n*25,301,true,155,20000+n from generate_series(1,4)n;
 insert into journal_line select invoice_id,9000,401,null,customer_id,41,opening_balance_line_id from invoice;
 insert into journal_line select invoice_id,9000,301,supplier_id,null,case when invoice_id%2=1 then 41 else 42 end,opening_balance_line_id from supplier_invoice;
 insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id,opening_balance_line_id)
 select 1,401,'2026-10-01',total_amount*exchange_rate,0,8000,1,total_amount,0,currency_id,opening_balance_line_id from invoice;
 insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id,opening_balance_line_id)
 select 1,301,'2026-10-01',0,total_amount*exchange_rate,8000,1,0,total_amount,currency_id,opening_balance_line_id from supplier_invoice;
 -- Persisted GL counterpart balances the shared opening. This is not a control
 -- account and must not enter either real reconciliation calculation.
 insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id)
 select 1,1,'2026-10-01',greatest(-sum(debit_amount-credit_amount),0),greatest(sum(debit_amount-credit_amount),0),8000,1,0,0,1 from gl_impact where transaction_id=8000;
 insert into "transaction" values(8101,1,'SYN-ORDINARY-AR','2026-10-02',2,3,null,60),(8102,1,'SYN-ORDINARY-AP','2026-10-02',2,2,20,null),(8201,2,'SYN-OTHER-AR','2026-10-01',2,1,null,70),(8202,2,'SYN-OTHER-AP','2026-10-01',2,1,30,null);
 insert into journal values(9101,8101,1,'SYN-ORDINARY-AR','2026-10-02'),(9102,8102,1,'SYN-ORDINARY-AP','2026-10-02'),(9201,8201,2,'SYN-OTHER-AR','2026-10-01'),(9202,8202,2,'SYN-OTHER-AP','2026-10-01');
 insert into invoice(invoice_id,invoice_number,customer_id,subsidiary_id,transaction_id,journal_id,invoice_date,due_date,currency_id,exchange_rate,total_amount,receivable_amount,receivable_account_id)values(9001,'SYN-ORDINARY-AR',60,1,8101,9101,'2026-09-20','2026-09-30',2,3,50,50,401),(9501,'SYN-OTHER-AR',70,2,8201,9201,'2026-09-20','2026-09-30',2,1,999,999,401);
 insert into supplier_invoice(invoice_id,invoice_number,invoice_type,supplier_id,subsidiary_id,transaction_id,journal_id,invoice_date,due_date,currency_id,exchange_rate,total_amount,payable_amount,payable_account_id)values(9002,'SYN-ORDINARY-AP','Factura estándar',20,1,8102,9102,'2026-09-20','2026-09-30',2,2,75,75,301),(9502,'SYN-OTHER-AP','Factura estándar',30,2,8202,9202,'2026-09-20','2026-09-30',2,1,999,999,301);
 insert into journal_line values(9001,9101,401,null,60,41,null),(9002,9102,301,20,null,41,null),(9501,9201,401,null,70,41,null),(9502,9202,301,30,null,41,null);
 insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id)values(1,401,'2026-10-02',150,0,8101,1,50,0,2),(1,301,'2026-10-02',0,150,8102,1,0,75,2),(2,401,'2026-10-01',999,0,8201,1,999,0,2),(2,301,'2026-10-01',0,999,8202,1,0,999,2);
 insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx,original_currency_id)
 select subsidiary_id,1,posting_date,credit_amount,debit_amount,transaction_id,accounting_book_id,credit_fx,debit_fx,original_currency_id from gl_impact where transaction_id in(8101,8102,8201,8202);
 `);
}

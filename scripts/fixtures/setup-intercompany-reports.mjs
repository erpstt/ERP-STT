import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';
const read=async path=>{const url=new URL(path,import.meta.url),full=fileURLToPath(url),entry=await lstat(full);assert.ok(entry.isFile()&&!entry.isSymbolicLink());assert.equal(await realpath(full),full);return(await readFile(url,'utf8')).replace(/\r\n/g,'\n');};
function definition(sql,name){const escaped=name.replaceAll('.','\\.'),items=[...sql.matchAll(new RegExp('create or replace function '+escaped+'\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$;','gi'))];assert.equal(items.length,1,'One actual report definition: '+name);return items[0][0];}
function currentDefinition(sql,name){const marker='CREATE OR REPLACE FUNCTION '+name+'(',start=sql.indexOf(marker),end=sql.indexOf('$function$;',start);assert.ok(start>=0&&end>start&&sql.indexOf(marker,start+marker.length)===-1,'One current per-report definition: '+name);return sql.slice(start,end+'$function$;'.length);}
export const reportNames=Object.freeze(['run_intercompany_loan_report','run_intercompany_commercial_report']);
export async function isolatedIntercompanyReports(kind){
 assert.ok(['loan','commercial'].includes(kind));const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const[{PGlite},{setupSessionBoundarySecurity},{assumeSecurityUser}]=await Promise.all([import('@electric-sql/pglite'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')]);db=new PGlite();await setupSessionBoundarySecurity(db);
  await db.exec(await read('./consolidation-internal-gate-current.sql'));
  await db.exec("delete from role_access_matrix where resource_key='legacy:all';alter table role_access_matrix add constraint intercompany_no_legacy check(resource_key<>'legacy:all');insert into role_access_matrix select r,k,true,false,false,false,null,now()from unnest(array[1,3])r cross join unnest(array['reports:accounting-reports','reports:intercompany-loans','reports:intercompany-commercial'])k");
  await db.exec(await read('./intercompany-report-read-model.sql'));
  const loan=await read('../../supabase/migrations/20261023150000_intercompany_loan_report.sql'),commercial=await read('../../supabase/migrations/20261023160000_intercompany_commercial_report.sql');
  // Install only the actual read engines, never the old migration's FX writes,
  // renames, ACLs or options which could replace a protected public entry.
  for(const[sql,name]of[[loan,reportNames[0]],[commercial,reportNames[1]]])await db.exec(definition(sql,'public.'+name));
  await db.exec(definition(loan,'public.run_accounting_report').replace('public.run_accounting_report(','public.run_accounting_report_before_intercompany_commercial('));
  await db.exec(definition(commercial,'public.run_accounting_report'));
  const secure=await read('../../supabase/migrations/20261103032056_secure_financial_reports_pdf_templates.sql');
  await db.exec('create schema report_template_private;revoke all on schema report_template_private from public,anon,authenticated,service_role');
  const enter=secure.match(/create function report_template_private\.enter\([\s\S]*?end\$\$;/)?.[0];assert.ok(enter);await db.exec(enter);await db.exec('revoke all on all functions in schema report_template_private from public,anon,authenticated,service_role');
  const harden=secure.match(/do \$harden\$[\s\S]*?end\$harden\$;/)?.[0];assert.ok(harden);
  const selected=harden.replace(/foreach sig in array array\[[\s\S]*?\] loop/,"foreach sig in array array['run_intercompany_loan_report(jsonb)','run_intercompany_commercial_report(jsonb)','run_accounting_report(text,jsonb)'] loop");assert.notEqual(selected,harden);await db.exec(selected);
  const delivery=await read('../../supabase/migrations/20261103040621_preserve_trusted_report_delivery_calculations.sql');
  await db.exec('create schema report_delivery_private;revoke all on schema report_delivery_private from public,anon,authenticated,service_role');
  const copy=delivery.match(/do \$copy\$[\s\S]*?end\$copy\$;/)?.[0];assert.ok(copy);
  const selectedCopy=copy.replace(/for item in select \* from\(values[\s\S]*?\)v\(signature,guarded\)loop/,"for item in select * from(values ('run_intercompany_loan_report(jsonb)',true),('run_intercompany_commercial_report(jsonb)',true),('run_accounting_report(text,jsonb)',true),('run_accounting_report_before_intercompany_commercial(text,jsonb)',false))v(signature,guarded)loop");assert.notEqual(selectedCopy,copy);await db.exec(selectedCopy);
  await db.exec('revoke all on all functions in schema report_delivery_private from public,anon,authenticated,service_role;revoke all on function public.run_accounting_report_before_intercompany_commercial(text,jsonb)from public,anon,authenticated,service_role');
  // Apply the published per-report boundary last. Installing only the older
  // common-menu wrapper would omit the specific resource checked in production.
  const perReport=await read('../report-role-permissions.sql');
  await db.exec('create schema report_access_private;revoke all on schema report_access_private from public,anon,authenticated,service_role');
  await db.exec(definition(perReport,'report_access_private.enter'));await db.exec('revoke all on function report_access_private.enter(text)from public,anon,authenticated,service_role');
  for(const name of [...reportNames,'run_accounting_report'])await db.exec(currentDefinition(perReport,'public.'+name));
  const seeded=kind==='loan'?await seedLoan(db):await seedCommercial(db);
  return{db,boundary,seeded,assume:(...args)=>assumeSecurityUser(db,...args),async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}
export async function movement(db,{label,date='2026-10-02',sid=1,currency=2,rate=2,account=119,debit=0,credit=0,company=null,customer=null,supplier=null,fx=null,opening=null,originalDebit=debit,originalCredit=credit,book=sid,posted=true,journalId}={}){
 let header;
 if(journalId)header=(await db.query('select * from journal where journal_id=$1',[journalId])).rows[0];else{
  const headerCurrency=fx||opening?1:currency,headerRate=fx||opening?1:rate;
  const t=(await db.query('insert into public."transaction"(tran_number,tran_date,subsidiary_id,currency_id,exchange_rate,customer_id,supplier_id)values($1,$2,$3,$4,$5,$6,$7)returning transaction_id',[label,date,sid,headerCurrency,headerRate,customer,supplier])).rows[0];
  header=(await db.query('insert into journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,exchange_rate,memo,fx_revaluation_run_id,total_debit,total_credit)values($1,$2,$3,$4,$5,$6,$1,$7,$8,$8)returning *',[label,date,t.transaction_id,sid,headerCurrency,headerRate,fx,debit+credit])).rows[0];
 }
 const line=(await db.query('insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note,related_company_id,original_currency_id,historical_exchange_rate,opening_balance_line_id,customer_id,supplier_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)returning journal_line_id',[header.journal_id,account,debit,credit,originalDebit,originalCredit,label,company,currency,rate,opening,customer,supplier])).rows[0];
 await db.query('insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note)values($1,900,$2,$3,$4,$5,$6)',[header.journal_id,credit,debit,originalCredit,originalDebit,'Synthetic balanced counterpart']);
 await db.query('update journal set total_debit=(select sum(debit)from journal_line where journal_id=$1),total_credit=(select sum(credit)from journal_line where journal_id=$1)where journal_id=$1',[header.journal_id]);
 if(posted)for(const [target,d,c,df,cf]of[[account,debit,credit,originalDebit,originalCredit],[900,credit,debit,originalCredit,originalDebit]])await db.query('insert into gl_impact(subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,accounting_book_id,debit_fx,credit_fx)values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[sid,target,date,d*(fx||opening?1:rate),c*(fx||opening?1:rate),header.transaction_id,book,df,cf]);
 return{journalId:header.journal_id,transactionId:header.transaction_id,lineId:line.journal_line_id};
}
async function seedLoan(db){
 const result={};for(const row of[
  {label:'OPEN-A',date:'2026-10-01',debit:25,company:10},{label:'OPEN-MISSING',date:'2026-10-01',debit:2},
  {label:'AR-A',debit:100,company:10},{label:'AP-A',account:219,credit:40,company:10},
  {label:'AR-B-LOCAL',date:'2026-10-03',currency:1,rate:1,debit:50,company:20},{label:'UNASSIGNED',date:'2026-10-03',debit:5},
  {label:'MULTI-A',date:'2026-10-03',debit:7,company:10}
 ])result[row.label]=await movement(db,row);
 result['MULTI-B']=await movement(db,{label:'MULTI-B',date:'2026-10-03',debit:11,company:20,journalId:result['MULTI-A'].journalId});
 await movement(db,{label:'UNPOSTED',debit:999,company:10,posted:false});await movement(db,{label:'SECONDARY-ONLY',debit:999,company:10,book:10});await movement(db,{label:'UNRELATED-ACCOUNT',account:113,debit:999,customer:10});
 return result;
}
async function seedCommercial(db){
 const result={};for(const direction of ['AR','AP']){
  const ar=direction==='AR',table=ar?'invoice':'supplier_invoice',party=ar?'customer_id':'supplier_id',account=ar?'receivable_account_id':'payable_account_id',balance=ar?'receivable_amount':'payable_amount',prefix=ar?'customer':'supplier';
  const invoice=(await db.query('insert into '+table+'(invoice_number,'+party+',subsidiary_id,'+account+',invoice_date,due_date,total_amount,'+balance+',currency_id,exchange_rate)values($1,10,1,$2,\'2026-10-02\',\'2026-10-03\',100,100,2,2)returning invoice_id',[direction+'-CROSS',ar?113:211])).rows[0];result[direction]=invoice.invoice_id;
  await db.query('insert into '+table+'(invoice_number,'+party+',subsidiary_id,'+account+',invoice_date,due_date,total_amount,'+balance+',withholding_total,currency_id,exchange_rate)values($1,10,1,$2,\'2026-10-02\',\'2026-10-03\',100,0,100,2,2)',[direction+'-WITHHELD',ar?113:211]);
  for(const [amount,status,date]of[[10,'APROBADO','2026-10-02'],[7,'ANULADO','2026-10-02'],[9,'APROBADO','2026-11-01']]){
   const payment=(await db.query('insert into '+prefix+'_payment(currency_id,exchange_rate,status,payment_date)values(1,3,$1,$2)returning payment_id',[status,date])).rows[0];await db.query('insert into '+prefix+'_payment_application values($1,$2,$3,$4)',[payment.payment_id,invoice.invoice_id,amount,date]);
  }
  for(const [kind,amount,rate]of[['credit',5,4],['debit',2,5]])await db.query('insert into '+(ar?'': 'supplier_')+kind+'_note(invoice_id,amount,note_date,currency_id,exchange_rate)values($1,$2,\'2026-10-02\',1,$3)',[invoice.invoice_id,amount,rate]);
  for(const [label,amount,increase]of[['INVOICE',100,true],['PAYMENT',15,false],['CREDIT',10,false],['DEBIT',5,true]])await movement(db,{label:direction+'-'+label,account:ar?113:211,...(ar?{customer:10}:{supplier:10}),debit:ar===increase?amount:0,credit:ar===increase?0:amount});
 }
 return result;
}

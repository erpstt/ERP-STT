// Synthetic PostgreSQL fixture for presentation-only sales invoice changes.
import assert from'node:assert/strict';
import{readFile,lstat,realpath}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import{isolatedBudgetControlRuntime}from'./isolated-budget-control-runtime.mjs';
const read=async url=>{const file=fileURLToPath(url),item=await lstat(file);assert.ok(item.isFile()&&!item.isSymbolicLink());assert.equal(await realpath(file),file);return(await readFile(url,'utf8')).replace(/\r\n/g,'\n');};
export async function setupSalesPdfUnificationIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const[{PGlite},{setupCustomerPaymentSecurity},{installAccessAdminSecurity},{installSessionBoundarySecurity},{assumeSecurityUser}]=await Promise.all([import('@electric-sql/pglite'),import('./setup-customer-payment-security.mjs'),import('./setup-access-admin-security.mjs'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')]);
  db=new PGlite();await setupCustomerPaymentSecurity(db);
  // Current Dec18 non-CR arithmetic/GL delta. Do not install unrelated FE APIs.
  const sql=await read(new URL('../../supabase/migrations/20261218145050_cr_sales_invoice_exemptions.sql',import.meta.url));
  await db.exec("alter table sales_invoice_line add column cr_tax_snapshot jsonb;alter table journal_line add column sales_tax_net numeric(24,6)check(sales_tax_net>=0 and sales_tax_net::text not in('NaN','Infinity','-Infinity'))");
  const helper=sql.match(/create function sales_invoice_private\.cr_exemption_for_line\([\s\S]*?end\$\$;/)?.[0];assert.ok(helper);await db.exec(helper);await db.exec('revoke all on function sales_invoice_private.cr_exemption_for_line(bigint,bigint,date,jsonb)from public,anon,authenticated,service_role');
  const patch=sql.match(/do \$patch\$[\s\S]*?end \$patch\$;/)?.[0],stop=patch?.indexOf(" d:=pg_get_functiondef('public.sales_invoice_context(bigint,text)'::regprocedure);");assert.ok(patch&&stop>0);await db.exec(patch.slice(0,stop)+'end $patch$;');
  await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);await db.exec(await read(new URL('./consolidation-internal-gate-current.sql',import.meta.url)));
  await db.exec("delete from role_access_matrix where resource_key='legacy:all';alter table role_access_matrix add constraint sales_pdf_no_legacy check(resource_key<>'legacy:all');update subsidiaries set name='Synthetic PDF company '||subsidiary_id;update countries set name='Synthetic non-CR country',country_code_iso2='XX';update tax_types set applies_to='Ambos' where tax_type_id=1");
  const assume=(...args)=>assumeSecurityUser(db,...args);
  const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0].value;
  const payload=()=>({invoice_number:'AUTO',customer_id:900,payment_term_id:1,invoice_date:'2026-10-15',fiscal_period_id:10,currency_id:1,exchange_rate:1,memo:'Synthetic PDF presentation invoice',unificar_lineas_pdf:true,lines:[{product_id:1,quantity:2,unit_price:50,tax_code_id:1,tax_rate:13,service_country_id:1,service_month:'2026-10',note:'Synthetic original A'},{product_id:1,quantity:1,unit_price:200,tax_code_id:1,tax_rate:13,service_country_id:1,service_month:'2026-10',note:'Synthetic original B'}],supports:[]});
  return{db,boundary,assume,value,payload,save:(p=payload(),id=null)=>value('select public.save_sales_invoice($1::jsonb,$2) value',[p,id]),
   async immutableState(id){await db.exec('reset role');const result={};for(const table of['sales_invoice_line','sales_invoice_withholding','journal','journal_line','gl_impact','transaction','customer_payment','customer_payment_application','customer_payment_withholding','bank_account','bank_transaction'])result[table]=(await db.query('select count(*)::int n,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from public."'+table+'"t')).rows[0];result.invoice=await value("select to_jsonb(i)-'unificar_lineas_pdf'-'unificar_lineas_pdf_descripcion' value from invoice i where invoice_id=$1",[id]);await assume();return result;},
   async pay(id,amount){return value('select save_customer_payment_with_advances($1,null) value',[{customer_id:900,account_id:1,date:'2026-10-16',period_id:10,location_id:1,rate:1,reference:'SYN-PDF-COLLECTION',memo:'Synthetic PDF paid invoice',bank_fee_amount:0,applications:[{invoice_id:id,amount}],advances:[],supports:[]}]);},
   async close(){try{await db.close();}finally{await boundary.close();}}
  };
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

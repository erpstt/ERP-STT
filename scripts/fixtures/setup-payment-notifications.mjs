import {readFile} from 'node:fs/promises';
import {setupSupplierPaymentSecurity} from './setup-supplier-payment-security.mjs';
import {installAccessAdminSecurity} from './setup-access-admin-security.mjs';
import {installSessionBoundarySecurity} from './setup-session-boundary-security.mjs';
import {assumeSecurityUser} from './isolated-security-user-db-test.mjs';

const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(sql=>sql.replaceAll('\r\n','\n'));
export const notificationMigrations=['20260920120000_supplier_payment_email_notifications.sql','20260920140000_customer_statement_notifications.sql','20261031172846_secure_supplier_payments.sql','20261201010000_travel_applications.sql'];
export const assumeNotificationUser=assumeSecurityUser;
async function assumeHistoricalUser(db,user=1,role=1,company=1){
 await db.exec('reset role');
 await db.query("insert into user_role_sessions values('notification-fixture',$1,$2)on conflict(session_id)do update set user_id=$1,role_id=$2",[user,role]);
 await db.query("insert into user_company_sessions values('notification-fixture',$1,$2)on conflict(session_id)do update set user_id=$1,subsidiary_id=$2",[user,company]);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-'+String(user).padStart(12,'0'),session_id:'notification-fixture'})]);
 await db.exec('set role authenticated');
}
export async function assumeNotificationWorker(db){await db.exec("reset role;select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false);set role service_role");}
export const seedNotificationPayment=(db,options={})=>seedPayment(db,options,assumeNotificationUser);
async function seedPayment(db,{reference='SYNTHETIC-NOTIFICATION',amount=40}={},assume){
 await assume(db);
 const invoice={invoice_number:reference,invoice_type:'Factura estándar',supplier_id:10,payment_term_id:1,invoice_date:'2026-10-31',fiscal_period_id:10,currency_id:1,exchange_rate:1,memo:'Synthetic notification invoice',lines:[{account_id:203,quantity:2,unit_price:50,tax_code_id:1,tax_rate:13,department_id:21}]};
 const invoiceId=(await db.query('select save_supplier_invoice($1,null) value',[invoice])).rows[0].value.invoiceId;
 const payload={supplier_id:10,account_id:1,date:'2026-10-31',period_id:10,location_id:1,rate:1,reference,memo:'Synthetic notification payment',applications:[{invoice_id:invoiceId,amount}],advances:[]};
 return (await db.query('select save_supplier_payment_with_advances($1,null) value',[payload])).rows[0].value.id;
}
export async function setupPaymentNotifications(db){
 let historicalPaymentId;
 await setupSupplierPaymentSecurity(db,{beforeSecurity:async()=>{
  // Synthetic identity/contact shape; the accounting writers and all outbox
  // bodies below are the repository SQL, never a fabricated snapshot engine.
  await db.exec("alter table suppliers add column email text;alter table supplier_payment add column travel_application_id bigint;update suppliers set email='supplier@example.invalid';update users set email='notification-'||user_id||'@example.invalid'");
  await db.exec('begin');
  try{historicalPaymentId=await seedPayment(db,{reference:'SYNTHETIC-HISTORICAL'},assumeHistoricalUser);await db.exec('reset role;commit');}
  catch(error){await db.exec('reset role;rollback');throw error;}
  await db.exec('drop function payment_email_history(bigint);drop function payment_email_resend(bigint,text)');
  await db.exec(await migration(notificationMigrations[0]));
  // Apply the unchanged shared-outbox DDL and first type-scoping DO block only;
  // unrelated customer aging functions are outside this supplier-mail fixture.
  const statements=await migration(notificationMigrations[1]);
  const start=statements.indexOf('alter table public.configuraciones_correos drop constraint'),end=statements.indexOf('-- Reuse the same aging calculation');
  if(start<0||end<=start||statements.slice(start,end).match(/do \$\$/g)?.length!==1)throw Error('Reviewed payment notification type patch changed');
  await db.exec(statements.slice(start,end));
  const travel=await migration(notificationMigrations[3]);
  const guards=[...travel.matchAll(/do \$guard\$[\s\S]*?end \$guard\$;/g)];
  if(guards.length!==1||!guards[0][0].includes("'public.payment_email_enqueue(bigint)'"))throw Error('Reviewed travel email exclusion changed');
  await db.exec(guards[0][0]);
 }});
 // Install the same current identity/session and A06 boundaries used by the
 // supplier-advance reporting fixture, retaining the real accounting/outbox
 // engines already installed above. These are all synthetic registered users.
 await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);
 const reviewed=(await readFile(new URL('./legacy-authorization-functions.sql',import.meta.url),'utf8')).replaceAll('\r\n','\n');
 const activation=await migration('20261102014321_activate_legacy_authorization_retirement_after_server.sql');
 for(const name of ['security_assert_role_access','security_resource_allowed']){
  const marker='CREATE OR REPLACE FUNCTION public.'+name+'(',start=reviewed.indexOf(marker),end=reviewed.indexOf('$function$;',start);
  if(start<0||end<=start||reviewed.indexOf(marker,start+marker.length)!==-1)throw Error('Reviewed notification authorization oracle changed');
  await db.exec(reviewed.slice(start,end+'$function$;'.length));
  const patches=[...activation.matchAll(/do \$patch\$[\s\S]*?end\$patch\$;/g)].map(m=>m[0]).filter(sql=>sql.includes("oid='public."+name+"(text,text)'::regprocedure"));
  if(patches.length!==1)throw Error('Reviewed notification A06 activation changed');await db.exec(patches[0]);
 }
 const boundary=activation.match(/delete from public\.role_access_matrix where resource_key='legacy:all';\s*alter table public\.role_access_matrix add constraint no_legacy_authorization check\(resource_key<>'legacy:all'\);/);
 if(!boundary)throw Error('Reviewed notification legacy boundary changed');await db.exec(boundary[0]);
 return {historicalPaymentId};
}

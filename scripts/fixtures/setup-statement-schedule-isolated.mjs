import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

const read=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(s=>s.replace(/\r\n/g,'\n'));
function uniqueSection(source,start,end){
 const at=source.indexOf(start);assert.ok(at>=0);assert.equal(source.indexOf(start,at+start.length),-1);
 const stop=source.indexOf(end,at+start.length);assert.ok(stop>at);return source.slice(at,stop);
}
function publicDefinition(source,name){
 const matches=[...source.matchAll(/create(?: or replace)? function public\.([a-z_]+)\([\s\S]*?\$\$[\s\S]*?\$\$;/g)].filter(m=>m[1]===name);
 assert.equal(matches.length,1);return matches[0][0];
}

// Calendar and settings only. No statement queue, scheduler worker, report,
// snapshot, claim, send or SMTP implementation is installed or simulated.
export async function setupStatementScheduleIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const [{PGlite},{setupSessionBoundarySecurity},{assumeSecurityUser}]=await Promise.all([
   import('@electric-sql/pglite'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')
  ]);
  db=new PGlite();await setupSessionBoundarySecurity(db);
  await db.exec(await readFile(new URL('./consolidation-internal-gate-current.sql',import.meta.url),'utf8'));
  await db.exec(`delete from role_access_matrix where resource_key='legacy:all';alter table role_access_matrix add constraint statement_schedule_no_legacy check(resource_key<>'legacy:all');
   alter table subsidiaries add column logo_url text,add column collections_contact_user_id bigint references users,
    add column collections_contact_name text,add column collections_contact_phone text;
   update subsidiaries set name='Synthetic statement company '||subsidiary_id;
   update users set first_name='Synthetic',last_name='Collections A'where user_id=2;
   update users set first_name='Synthetic',last_name='Collections B'where user_id=1;
   update subsidiaries set collections_contact_user_id=2,collections_contact_phone='SYN-0001'where subsidiary_id=1;
   update subsidiaries set collections_contact_user_id=1,collections_contact_phone='SYN-0002'where subsidiary_id=2;
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values
    (1,'configuration:notification-templates',true,false,true,false),(3,'configuration:notification-templates',true,false,false,false);
  `);
  const payment=await read('20260920120000_supplier_payment_email_notifications.sql');
  const table=uniqueSection(payment,'create table public.configuraciones_correos (','create table public.comunicaciones_logs (');await db.exec(table);
  const customer=await read('20260920140000_customer_statement_notifications.sql');
  const typeChanges=customer.split('\n').filter(line=>line.startsWith('alter table public.configuraciones_correos '));assert.equal(typeChanges.length,2);assert.match(typeChanges[1],/ESTADO_CUENTA/);await db.exec(typeChanges.join('\n'));
  await db.exec('alter table configuraciones_correos enable row level security;revoke all on configuraciones_correos from public,anon,authenticated,service_role');
  const schedule=await read('20260921100000_customer_statement_schedule.sql');
  await db.exec(schedule.slice(0,schedule.indexOf('-- Days 29-31')));
  await db.exec(publicDefinition(schedule,'statement_schedule_due'));
  const revoke=schedule.match(/revoke all on function public\.statement_schedule_due\(integer,time,timestamp\) from public,anon,authenticated;/)?.[0];assert.ok(revoke);await db.exec(revoke);
  await db.exec(publicDefinition(schedule,'statement_settings'));
  // Reuse the captured ledger source as a second provenance check, not its
  // synthetic fixture.user/role/sid identity implementation or report stubs.
  const baseline=JSON.parse(await readFile(new URL('./statement-worker-baseline.json',import.meta.url),'utf8'));
  const matches=baseline.filter(x=>x.signature==='statement_settings(text,jsonb)');assert.equal(matches.length,1);
  assert.equal((await db.query("select prosrc from pg_proc where oid='statement_settings(text,jsonb)'::regprocedure")).rows[0].prosrc.trim(),matches[0].source.replace(/\r\n/g,'\n').trim());
  const financial=await read('20261103032056_secure_financial_reports_pdf_templates.sql');
  const enter=financial.match(/create function report_template_private\.enter\([\s\S]*?end\$\$;/g);assert.equal(enter?.length,1);
  await db.exec('create schema report_template_private;revoke all on schema report_template_private from public,anon,authenticated,service_role');await db.exec(enter[0]);
  await db.exec('revoke all on function report_template_private.enter(text,text)from public,anon,authenticated,service_role');
  const ledger=await read('20261103040638_secure_direct_ledger_customer_statements.sql');
  const guards=ledger.match(/do \$guard\$[\s\S]*?end\$guard\$;/g);assert.equal(guards?.length,1);
  const signatures="array['statement_customer(bigint,date,bigint)','statement_send(bigint,date,text,uuid,bigint)','statement_settings(text,jsonb)']";
  assert.equal(guards[0].split(signatures).length,2);await db.exec(guards[0].replace(signatures,"array['statement_settings(text,jsonb)']"));
  const descriptor=async()=>(await db.query("select oid::int oid,proowner::int owner,prosecdef,provolatile,proconfig,proacl::text acl from pg_proc where oid='statement_settings(text,jsonb)'::regprocedure")).rows[0];
  const protectedDescriptor=await descriptor();
  const collections=await read('20261202220109_statement_collections_contact.sql');
  const contactSettings=uniqueSection(collections,'do $$declare definition text;marker text;contact text:'," definition:=pg_get_functiondef('public.statement_snapshot(bigint,bigint,date)'::regprocedure);");
  assert.match(contactSettings,/statement_settings/);assert.match(contactSettings,/cobros_correo/);await db.exec(contactSettings+'end$$;');
  const manual=await read('20261202225352_statement_manual_delivery_feedback.sql');
  const defaults=manual.match(/create function report_delivery_private\.statement_default_template\(\)[\s\S]*?\$\$[\s\S]*?\$\$;/g);assert.equal(defaults?.length,1);
  await db.exec('create schema report_delivery_private;revoke all on schema report_delivery_private from public,anon,authenticated,service_role');await db.exec(defaults[0]);
  await db.exec('revoke all on function report_delivery_private.statement_default_template()from public,anon,authenticated,service_role');
  const defaultSettings=uniqueSection(manual," definition:=pg_get_functiondef('public.statement_settings(text,jsonb)'::regprocedure);"," definition:=pg_get_functiondef('public.statement_send(bigint,date,text,uuid,bigint)'::regprocedure);");
  assert.match(defaultSettings,/statement_default_template/);await db.exec('do $$declare definition text;marker text;begin\n'+defaultSettings+'end$$;');
  assert.deepEqual(await descriptor(),protectedDescriptor);
  const body=(await db.query("select prosrc from pg_proc where oid='statement_settings(text,jsonb)'::regprocedure")).rows[0].prosrc;
  assert.match(body,/report_template_private\.enter\('configuration:notification-templates'/);assert.match(body,/cobros_correo/);assert.match(body,/statement_default_template/);
  const owner=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");};
  const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
  const assume=(user=4,role=5,company=1,device=user,session)=>assumeSecurityUser(db,user,role,company,device,session);
  const settings=(action='get',payload={})=>value('select statement_settings($1,$2)value',[action,payload]);
  const rows=async()=>{await owner();return(await db.query('select *from configuraciones_correos order by id_subsidiaria,tipo_notificacion')).rows;};
  await owner();return{db,boundary,owner,value,assume,settings,rows,protectedDescriptor,
   async close(){try{await db.close();}finally{await boundary.close();}}
  };
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

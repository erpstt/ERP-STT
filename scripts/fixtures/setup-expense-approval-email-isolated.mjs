import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

const source=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(s=>s.replace(/\r\n/g,'\n'));
function definition(sql,name){
 const matches=[...sql.matchAll(/create or replace function public\.([a-z_]+)\([\s\S]*?\$\$[\s\S]*?\$\$;/g)].filter(m=>m[1]===name);
 assert.equal(matches.length,1,'One exact notification function: '+name);return matches[0][0];
}

// No external database, Auth or mail transport exists in this fixture. The
// payment, workflow and outbox SQL bodies are real; catalogs and actors are
// synthetic. PGlite supplies PostgreSQL semantics, not native worker contention.
export async function setupExpenseApprovalEmailIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const [{PGlite},{setupOtherPaymentUpAdministrative},{installAccessAdminSecurity},{installSessionBoundarySecurity,authId,authSession,hash},{assumeSecurityUser}]=await Promise.all([
   import('@electric-sql/pglite'),import('./setup-other-payment-up-administrative-approval.mjs'),import('./setup-access-admin-security.mjs'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')
  ]);
  db=new PGlite();await setupOtherPaymentUpAdministrative(db);
  // Structure required by the real Nov02 beneficiary projection. The shared
  // beneficiary setup cannot be called here because it recreates the engine.
  for(const table of ['suppliers','employees'])await db.exec(`alter table ${table}
   add column if not exists payment_beneficiary_name text,add column if not exists payment_bank_id bigint references banks(bank_id),
   add column if not exists payment_iban text,add column if not exists payment_account_number text,
   add column if not exists payment_currency_id bigint references currencies(currency_id),
   add column if not exists secondary_payment_bank_id bigint references banks(bank_id),add column if not exists secondary_payment_iban text,
   add column if not exists secondary_payment_account_number text,add column if not exists secondary_payment_currency_id bigint references currencies(currency_id)`);
  await db.exec(`create table other_names(other_name_id bigint primary key,subsidiary_id bigint not null references subsidiaries,
   other_name_number text,name text,identification text,is_active boolean not null default true,
   payment_beneficiary_name text,payment_bank_id bigint references banks,payment_iban text,payment_account_number text,
   payment_currency_id bigint references currencies,secondary_payment_bank_id bigint references banks,secondary_payment_iban text,
   secondary_payment_account_number text,secondary_payment_currency_id bigint references currencies);
   alter table solicitudes_pago_lineas add constraint solicitudes_pago_lineas_tipo_tercero_check check(tipo_tercero in('Cliente','Proveedor','Empleado','Agencia Tributaria')),
   add constraint solicitudes_pago_lineas_single_party_check check(num_nonnulls(id_cliente,id_proveedor,id_empleado,id_agencia_tributaria)<=1);
   alter table journal_line add constraint journal_line_entity_type_allowed check(entity_type is null or entity_type in('Cliente','Proveedor','Empleado','Agencia Tributaria'));
   alter table subsidiaries add column if not exists logo_url text,add column if not exists legal_name text,add column if not exists tax_id text,
    add column if not exists finance_approver_user_id bigint references users;
   alter table currencies add column if not exists name text,add column if not exists symbol text;
   alter table customers add column if not exists tax_id text;
   alter table employees add column if not exists identification text,add column if not exists department_id bigint;
   create table configuraciones_correos(id uuid primary key default gen_random_uuid(),id_subsidiaria bigint not null references subsidiaries,
    tipo_notificacion text not null,asunto_template varchar(200)not null,cuerpo_template text not null,activo boolean not null default false,
    updated_by_email text,updated_at timestamptz not null default now(),unique(id_subsidiaria,tipo_notificacion));
   alter table configuraciones_correos enable row level security;
   revoke all on configuraciones_correos from public,anon,authenticated,service_role;
   create function auth.role()returns text language sql stable as $$select auth.jwt()->>'role'$$;
   grant usage on schema auth to service_role;
  `);
  const watched=[
   'public.pr_transition(jsonb)','public.wf_notify_level(bigint)','payment_request_private.wf_notify_level(bigint)',
   'payment_request_private.pr_transition(jsonb)','payment_request_private.pr_resolve_payment_request_approver(bigint)'
  ];
  async function protectedCatalog(){return(await db.query(`select p.oid::int oid,p.prosrc,p.prosecdef,p.proconfig,p.proacl::text acl,p.pronamespace::int schema
   from pg_proc p where p.oid=any($1::regprocedure[])order by p.oid`,[watched])).rows;}
  const protectedBefore=await protectedCatalog();
  const email=await source('20261005100000_expense_approval_email_notifications.sql');
  const start=email.indexOf('insert into public.configuraciones_correos('),stop=email.indexOf('create or replace function public.expense_approval_email_ensure_template(');
  assert.ok(start>0&&stop>start);await db.exec(email.slice(start,stop));
  // In particular, do NOT replay the old wf_notify_level definition or its
  // historical grants: the current public guard and private engine stay intact.
  for(const name of ['expense_approval_email_ensure_template','expense_approval_email_snapshot','expense_approval_email_enqueue','expense_approval_email_settings','expense_approval_email_claim','expense_approval_email_finish'])await db.exec(definition(email,name));
  assert.deepEqual(await protectedCatalog(),protectedBefore);
  // Checkout line endings must match the LF literals in this guarded patch.
  for(const target of ['payment_request_private.payment_request_report_options()','payment_request_private.run_payment_request_report(jsonb)']){
   const text=(await db.query('select pg_get_functiondef($1::regprocedure)d',[target])).rows[0].d;
   await db.exec(text.replace(/\r\n/g,'\n'));
  }
  const taxReport=(await source('20261027101000_payment_request_tax_agency_reporting.sql'))
   .replaceAll('public.payment_request_report_options()','payment_request_private.payment_request_report_options()')
   .replaceAll('public.run_payment_request_report(jsonb)','payment_request_private.run_payment_request_report(jsonb)');
  await db.exec(taxReport);
  const snapshot=(await db.query("select pg_get_functiondef('public.expense_approval_email_snapshot(bigint,bigint,bigint)'::regprocedure) d")).rows[0].d;
  const old='employee.department_id,customer.department_id,center_customer.department_id';
  assert.equal(snapshot.split(old).length,3);await db.exec(snapshot.replaceAll(old,'l.id_departamento,employee.department_id,customer.department_id,center.department_id,center_customer.department_id'));
  await db.exec(`revoke all on function expense_approval_email_ensure_template(bigint),expense_approval_email_snapshot(bigint,bigint,bigint),expense_approval_email_enqueue(bigint,bigint,bigint),expense_approval_email_settings(text,jsonb),expense_approval_email_claim(),expense_approval_email_finish(uuid,uuid,text,text,text)from public,anon,authenticated;
   grant execute on function expense_approval_email_settings(text,jsonb)to authenticated;
   grant execute on function expense_approval_email_claim(),expense_approval_email_finish(uuid,uuid,text,text,text)to service_role;`);
  await db.exec('begin');try{await db.exec(await source('20261102180607_payment_request_beneficiary_bank_accounts.sql'));await db.exec('commit');}catch(e){await db.exec('rollback');throw e;}
  // Real latest finance routing and restart-history preservation, including its
  // original source guard. Company-maintenance APIs are outside this fixture.
  await db.exec('begin');try{await db.exec(await source('20261222160536_other_payments_finance_approval.sql'));await db.exec('commit');}catch(e){await db.exec('rollback');throw e;}
  await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);
  await db.exec(await readFile(new URL('./consolidation-internal-gate-current.sql',import.meta.url),'utf8'));
  // Apply the exact Nov01 recipient trigger and raw workflow-table closure.
  // The inbox/list/report APIs themselves are not under test here. Preserve
  // that migration's tighter notify ACL without replaying historical grants.
  const inbox=await source('20261101132806_secure_approval_inbox.sql');
  const guard=inbox.match(/create function approval_inbox_private\.guard_step_recipients\(\)[\s\S]*?end\$\$;/)?.[0];
  const trigger=inbox.match(/create trigger approval_step_recipient_scope[^;]+;/)?.[0];
  const closure=inbox.match(/do \$\$declare t text;p record;c record;begin foreach t[\s\S]*?end loop;end\$\$;/)?.[0];
  const notifyRevocation=inbox.match(/revoke all on function public\.wf_inbox\(\)[^\n]*public\.wf_notify_level\(bigint\)from public,anon,authenticated,service_role;/)?.[0];
  assert.ok(guard&&trigger&&closure&&notifyRevocation);
  await db.exec('create schema approval_inbox_private;revoke all on schema approval_inbox_private from public,anon,authenticated,service_role;');
  await db.exec(guard);await db.exec(trigger);await db.exec(closure);
  await db.exec('revoke all on function public.wf_notify_level(bigint)from public,anon,authenticated,service_role;revoke all on function approval_inbox_private.guard_step_recipients()from public,anon,authenticated,service_role;');
  await db.exec(`delete from role_access_matrix where resource_key='legacy:all';alter table role_access_matrix add constraint expense_fixture_no_legacy check(resource_key<>'legacy:all');
   update subsidiaries set name='Synthetic expense company '||subsidiary_id;
   update subsidiaries set finance_approver_user_id=3 where subsidiary_id=1;
   update users set email='synthetic-expense-'||user_id||'@example.invalid';
   update departments set type='Interno' where department_id=21;
  `);
  // User 11 was created by the UP routing fixture. Register the same current
  // Auth/device/session boundary used for users 1..4, with wholly synthetic IDs.
  await db.query('insert into auth.users(id,email)select auth_user_id,email from users where user_id=11 on conflict do nothing');
  await db.query('insert into auth.sessions(id,user_id)values($1,$2)',[authSession(11),authId(11)]);
  await db.exec('set role service_role');await db.query("select security_register_login($1,$2,$3,$4,'Synthetic expense approver',now()+interval '1 hour',null)",[authId(11),authSession(11),hash('jwt-11'),hash('device-11')]);await db.exec('reset role');
  const catalog=await protectedCatalog();
  const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.value;
  const owner=()=>db.exec('reset role');
  const assume=(user=1,role=1,company=1,device=user,session=authSession(user))=>assumeSecurityUser(db,user,role,company,device,session);
  async function service(){await owner();await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'service_role'})]);await db.exec('set role service_role');}
  let sequence=0;
  const line=(kind='UP')=>kind==='UP'?{accountId:203,entityType:'Cliente',entityId:10,departmentId:20,costCenterId:40,concept:'Synthetic UP detail',amount:17.25}
   :{accountId:203,entityType:'Proveedor',entityId:10,departmentId:21,concept:'Synthetic internal detail',amount:18.5};
  async function save(label='REQUEST',kind='UP'){
   await assume();return value('select public.pr_save($1) value',[{type:'OTROS',currencyId:1,plannedDate:'2026-10-31',concept:'Synthetic original '+label+' '+(++sequence),lines:[line(kind)]}]);
  }
  async function transition(id,action){const header=await value('select public.pr_detail($1) value',[{id}]);return value('select public.pr_transition($1) value',[{id,version:header.header.version,transition:action}]);}
  async function submit(label,kind='UP'){const request=await save(label,kind);const submission=await transition(request.id,'SUBMIT');await owner();const workflow=(await db.query("select i.id instance_id,s.id step_id,s.nivel,s.usuario_aprobador_id from wf_instances i join wf_instance_steps s on s.instance_id=i.id and s.nivel=i.current_level where i.entity_type='PAYMENT_REQUEST'and i.entity_id=$1",[request.id])).rows[0];assert.ok(workflow);const numero=await value('select numero value from solicitudes_pago where id=$1',[request.id]);return{...request,...workflow,numero,submission};}
  async function jobs(request){await owner();return(await db.query('select *from expense_approval_email_outbox where request_id=$1 order by approval_level,id',[request.id])).rows;}
  return{db,boundary,value,owner,assume,service,line,save,submit,transition,jobs,catalog,protectedBefore,
   async notify(instance){await owner();await db.query('select payment_request_private.wf_notify_level($1)',[instance]);},
   async claim(){await service();return value('select public.expense_approval_email_claim() value');},
   async finish(id,lease,status='ENVIADO',message='synthetic-message',error=null){await service();return value('select public.expense_approval_email_finish($1,$2,$3,$4,$5) value',[id,lease,status,message,error]);},
   async close(){try{await db.close();}finally{await boundary.close();}}
  };
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

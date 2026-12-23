import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

const read=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(s=>s.replace(/\r\n/g,'\n'));
const fixture=name=>readFile(new URL('./'+name,import.meta.url),'utf8').then(s=>s.replace(/\r\n/g,'\n'));
function oneDefinition(sql,name){
 const matches=[...sql.matchAll(/create or replace function public\.([a-z_]+)\([\s\S]*?\$\$[\s\S]*?\$\$;/g)].filter(m=>m[1]===name);
 assert.equal(matches.length,1,'One real function: '+name);return matches[0][0];
}

async function completeAuditSchema(db){
 const source=await read('20261004100000_up_approver_routing.sql');
 const declaration=source.match(/create table if not exists public\.cost_center_up_approver_audit\([\s\S]*?\n\);/)?.[0];
 assert.ok(declaration);assert.equal((await db.query('select count(*)::int n from cost_center_up_approver_audit')).rows[0].n,0);
 const oid=(await db.query("select 'cost_center_up_approver_audit'::regclass::oid::int oid")).rows[0].oid;
 const columns=declaration.slice(declaration.indexOf('(')+1,declaration.lastIndexOf(')')).trim().split('\n').map(s=>s.trim().replace(/,$/,''));
 assert.equal(columns.length,9);
 // Upgrade the empty reduced shared fixture in place. Its table/function OIDs
 // survive; the real declaration supplies all required columns and constraints.
 for(const clause of columns){
  const name=clause.match(/^([a-z_]+)\s/)?.[1];assert.ok(name);
  const exists=(await db.query("select exists(select 1 from pg_attribute where attrelid='cost_center_up_approver_audit'::regclass and attname=$1 and not attisdropped)ok",[name])).rows[0].ok;
  if(!exists)await db.exec('alter table cost_center_up_approver_audit add column '+clause);
  if(/not null|primary key/.test(clause))await db.exec('alter table cost_center_up_approver_audit alter column '+name+' set not null');
  if(/primary key/.test(clause))await db.exec('alter table cost_center_up_approver_audit add primary key('+name+')');
  const reference=clause.match(/references public\.[a-z_]+\([a-z_]+\) on delete restrict/);if(reference)await db.exec('alter table cost_center_up_approver_audit add foreign key('+name+') '+reference[0]);
  const check=clause.match(/check\([\s\S]*\)$/);if(check)await db.exec('alter table cost_center_up_approver_audit add '+check[0]);
 }
 const initialPolicy=source.slice(source.indexOf('create index if not exists cost_center_up_audit_scope_idx'),source.indexOf('create or replace function public.up_approver_has_permission('));
 assert.match(initialPolicy,/grant select/);await db.exec(initialPolicy);
 // The actual second policy ends at its outer parenthesis on a separate line.
 const currentPolicy=source.slice(source.lastIndexOf('drop policy if exists cost_center_up_audit_read'),source.indexOf('create or replace function public.up_approver_access('));
 assert.match(currentPolicy,/ORG_UP_APPROVER_VIEW/);await db.exec(currentPolicy);
 const secure=await read('20261101160132_secure_classes_cost_centers.sql');
 const close=secure.slice(secure.indexOf('-- Only the owner engine may append the reassignment audit.'),secure.indexOf("notify pgrst,'reload schema'"));
 assert.match(close,/revoke insert,update,delete,truncate/);await db.exec(close);
 assert.equal((await db.query("select 'cost_center_up_approver_audit'::regclass::oid::int oid")).rows[0].oid,oid);
 return{oid,declarationSha256:createHash('sha256').update(declaration).digest('hex')};
}

// One in-memory PostgreSQL instance: reassignment and later payment routing see
// the same real catalog state. No second schema constructor is replayed.
export async function setupUpApproverRoutingIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const [{PGlite},{setupCostClassMasterSecurity},{applyCxpSubsidiaryApproval},{applyOtherPaymentUpAdministrative},{installAccessAdminSecurity},{installSessionBoundarySecurity,authId,authSession,hash},{assumeSecurityUser}]=await Promise.all([
   import('@electric-sql/pglite'),import('./setup-cost-class-master-security.mjs'),import('./setup-cxp-subsidiary-approval.mjs'),import('./setup-other-payment-up-administrative-approval.mjs'),import('./setup-access-admin-security.mjs'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')
  ]);
  db=new PGlite();await setupCostClassMasterSecurity(db);
  const watched=['public.up_reassign_cost_centers(jsonb)','cost_center_master_private.up_reassign_cost_centers(jsonb)','public.up_approver_options()'];
  const fingerprint=async()=>(await db.query('select p.oid::int oid,p.prosrc,p.prosecdef,p.proconfig,p.proacl::text acl from pg_proc p where p.oid=any($1::regprocedure[])order by p.oid',[watched])).rows;
  const before=await fingerprint();const audit=await completeAuditSchema(db);assert.deepEqual(await fingerprint(),before);
  // Captured published role oracles are JSON string literals, not JavaScript
  // evaluation. The November migration still checks the original body hashes.
  const captured=await fixture('setup-cxp-subsidiary-approval.mjs');
  assert.equal(createHash('sha256').update(captured).digest('hex'),'28bf2cf76b13de2b89a32985fc4456123e3a01f7cb6ebd736d18fe652bd4b0c4');
  const arrays=[...captured.matchAll(/^const approvalOracles = (\[[^\n]+\]);$/gm)];assert.equal(arrays.length,1);
  const oracles=JSON.parse(arrays[0][1]);assert.equal(oracles.length,2);
  for(const [index,name]of ['app_is_admin','security_assert_role_access'].entries()){
   assert.ok(oracles[index].startsWith('CREATE OR REPLACE FUNCTION public.'+name+'('));await db.exec(oracles[index]);
  }
  const resolver=(await db.query("select pg_get_functiondef('payment_request_private.pr_resolve_payment_request_approver(bigint)'::regprocedure)d")).rows[0].d;
  await db.exec(resolver.replace(/\r\n/g,'\n'));
  await db.exec(`insert into roles(role_id,role_name,is_system_role)values(91,'Synthetic routing approver',false);
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(91,'accounting:payment-requests',true,false,false,false);
   insert into users(user_id,auth_user_id,is_active,first_name,last_name,email)values(11,'00000000-0000-0000-0000-000000000011',true,'Synthetic','Administrative','synthetic-admin@example.invalid');
   insert into user_roles(user_id,role_id)values(11,91);insert into user_subsidiaries(user_id,subsidiary_id)values(11,1);
   update subsidiaries set administrative_approver='user:11',default_up_approver_id=3,tax_supervisor_user_id=2 where subsidiary_id=1;
   alter table subsidiaries add column if not exists finance_approver_user_id bigint references users;
   update subsidiaries set finance_approver_user_id=3 where subsidiary_id=1;
  `);
  await applyCxpSubsidiaryApproval(db);await applyOtherPaymentUpAdministrative(db);
  // The real outbox and current beneficiary projection are installed using the
  // same reviewed source pattern as the already-published expense fixture.
  for(const table of ['suppliers','employees'])await db.exec(`alter table ${table}
   add column if not exists payment_beneficiary_name text,add column if not exists payment_bank_id bigint references banks(bank_id),
   add column if not exists payment_iban text,add column if not exists payment_account_number text,add column if not exists payment_currency_id bigint references currencies,
   add column if not exists secondary_payment_bank_id bigint references banks,add column if not exists secondary_payment_iban text,
   add column if not exists secondary_payment_account_number text,add column if not exists secondary_payment_currency_id bigint references currencies`);
  await db.exec(`create table other_names(other_name_id bigint primary key,subsidiary_id bigint not null references subsidiaries,other_name_number text,name text,identification text,is_active boolean not null default true,
   payment_beneficiary_name text,payment_bank_id bigint references banks,payment_iban text,payment_account_number text,payment_currency_id bigint references currencies,
   secondary_payment_bank_id bigint references banks,secondary_payment_iban text,secondary_payment_account_number text,secondary_payment_currency_id bigint references currencies);
   alter table solicitudes_pago_lineas add constraint solicitudes_pago_lineas_tipo_tercero_check check(tipo_tercero in('Cliente','Proveedor','Empleado','Agencia Tributaria')),
    add constraint solicitudes_pago_lineas_single_party_check check(num_nonnulls(id_cliente,id_proveedor,id_empleado,id_agencia_tributaria)<=1);
   alter table journal_line add constraint journal_line_entity_type_allowed check(entity_type is null or entity_type in('Cliente','Proveedor','Empleado','Agencia Tributaria'));
   alter table subsidiaries add column if not exists logo_url text,add column if not exists legal_name text,add column if not exists tax_id text;
   alter table currencies add column if not exists name text,add column if not exists symbol text;
   alter table customers add column if not exists tax_id text;alter table employees add column if not exists identification text,add column if not exists department_id bigint;
   create table configuraciones_correos(id uuid primary key default gen_random_uuid(),id_subsidiaria bigint not null references subsidiaries,tipo_notificacion text not null,
    asunto_template varchar(200)not null,cuerpo_template text not null,activo boolean not null default false,updated_by_email text,updated_at timestamptz not null default now(),unique(id_subsidiaria,tipo_notificacion));
   alter table configuraciones_correos enable row level security;revoke all on configuraciones_correos from public,anon,authenticated,service_role;
   create function auth.role()returns text language sql stable as $$select auth.jwt()->>'role'$$;grant usage on schema auth to service_role;`);
  const email=await read('20261005100000_expense_approval_email_notifications.sql');
  const start=email.indexOf('insert into public.configuraciones_correos('),stop=email.indexOf('create or replace function public.expense_approval_email_ensure_template(');assert.ok(start>0&&stop>start);await db.exec(email.slice(start,stop));
  const protectedWorkflow=(await db.query("select p.oid::int oid,p.prosrc,p.proacl::text acl,p.prosecdef,p.proconfig from pg_proc p where p.oid=any(array['public.pr_transition(jsonb)'::regprocedure,'public.wf_notify_level(bigint)'::regprocedure,'payment_request_private.wf_notify_level(bigint)'::regprocedure])order by p.oid")).rows;
  for(const name of ['expense_approval_email_ensure_template','expense_approval_email_snapshot','expense_approval_email_enqueue','expense_approval_email_settings','expense_approval_email_claim','expense_approval_email_finish'])await db.exec(oneDefinition(email,name));
  assert.deepEqual((await db.query("select p.oid::int oid,p.prosrc,p.proacl::text acl,p.prosecdef,p.proconfig from pg_proc p where p.oid=any(array['public.pr_transition(jsonb)'::regprocedure,'public.wf_notify_level(bigint)'::regprocedure,'payment_request_private.wf_notify_level(bigint)'::regprocedure])order by p.oid")).rows,protectedWorkflow);
  for(const target of ['payment_request_private.payment_request_report_options()','payment_request_private.run_payment_request_report(jsonb)'])await db.exec((await db.query('select pg_get_functiondef($1::regprocedure)d',[target])).rows[0].d.replace(/\r\n/g,'\n'));
  await db.exec((await read('20261027101000_payment_request_tax_agency_reporting.sql')).replaceAll('public.payment_request_report_options()','payment_request_private.payment_request_report_options()').replaceAll('public.run_payment_request_report(jsonb)','payment_request_private.run_payment_request_report(jsonb)'));
  const snapshot=(await db.query("select pg_get_functiondef('public.expense_approval_email_snapshot(bigint,bigint,bigint)'::regprocedure)d")).rows[0].d;
  const old='employee.department_id,customer.department_id,center_customer.department_id';assert.equal(snapshot.split(old).length,3);
  await db.exec(snapshot.replaceAll(old,'l.id_departamento,employee.department_id,customer.department_id,center.department_id,center_customer.department_id'));
  await db.exec(`revoke all on function expense_approval_email_ensure_template(bigint),expense_approval_email_snapshot(bigint,bigint,bigint),expense_approval_email_enqueue(bigint,bigint,bigint),expense_approval_email_settings(text,jsonb),expense_approval_email_claim(),expense_approval_email_finish(uuid,uuid,text,text,text)from public,anon,authenticated;
   grant execute on function expense_approval_email_settings(text,jsonb)to authenticated;grant execute on function expense_approval_email_claim(),expense_approval_email_finish(uuid,uuid,text,text,text)to service_role;`);
  for(const migration of ['20261102180607_payment_request_beneficiary_bank_accounts.sql','20261222160536_other_payments_finance_approval.sql']){
   await db.exec('begin');try{await db.exec(await read(migration));await db.exec('commit');}catch(error){await db.exec('rollback');throw error;}
  }
  await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);await db.exec(await fixture('consolidation-internal-gate-current.sql'));
  await db.exec(`delete from role_access_matrix where resource_key='legacy:all';alter table role_access_matrix add constraint isolated_up_no_legacy check(resource_key<>'legacy:all');
   update subsidiaries set name='Synthetic UP company '||subsidiary_id;update users set email='synthetic-up-'||user_id||'@example.invalid';
   insert into auth.sessions(id,user_id)values('${authSession(11)}','${authId(11)}');
  `);
  await db.exec('set role service_role');await db.query("select security_register_login($1,$2,$3,$4,'Synthetic UP administrative actor',now()+interval '1 hour',null)",[authId(11),authSession(11),hash('jwt-11'),hash('device-11')]);await db.exec('reset role');
  for(const [role,edit,manage]of [[501,false,false],[502,true,false],[503,false,true],[504,true,true]]){
   await db.query('insert into roles(role_id,role_name,is_system_role)values($1,$2,false)',[role,'Synthetic UP matrix '+role]);await db.query('insert into user_roles(user_id,role_id)values(1,$1)',[role]);
   await db.query("insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values($1,'organization:cost-centers',true,false,$2,false)",[role,edit]);
   await db.query("insert into role_permissions(role_id,permission_id)select $1,permission_id from permissions where code='ORG_UP_APPROVER_VIEW'or(code='ORG_UP_APPROVER_MANAGE'and $2)",[role,manage]);
  }
  const owner=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");};
  const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.value;
  const assume=(user=1,role=1,company=1,device=user,session=authSession(user))=>assumeSecurityUser(db,user,role,company,device,session);
  let sequence=0;
  async function center(kind='CLIENTE',approver=2,company=1){
   assert.ok(company===1||company===2);await assume(1,1,company);const department=await value('select save_organization_master($1,$2,null)value',['departments',{name:'Synthetic UP department '+(++sequence),type:kind==='CLIENTE'?'Cliente':'Interno',is_inactive:false,subsidiary_ids:[company]}]);
   let customer=null;
   if(kind==='CLIENTE')customer=await value("select save_entity_master('customers',$1,null)value",[{company_name:'Synthetic UP customer '+sequence,tax_id:'SYN-UP-'+sequence,customer_type:'Empresa',department_id:department.department_id,credit_limit:0,is_intercompany:false,applies_withholding:false,envio_estado_cuenta_auto:false,subsidiary_ids:[company],currency_ids:[company],withholding_rules:[]}]);
   return value("select save_organization_master('cost-centers',$1,null)value",[{name:'Synthetic UP center '+sequence,subsidiary_id:company,cost_center_type:kind,customer_id:customer?.customer_id??null,department_id:department.department_id,class_id:null,up_approver_id:kind==='CLIENTE'?approver:null}]);
  }
  async function save(centers,kind='CLIENTE'){
   await assume();const lines=kind==='TAX'?[{accountId:203,entityType:'Agencia Tributaria',entityId:1,departmentId:centers[0].department_id,concept:'Synthetic tax routing',amount:25}]:centers.map(c=>({accountId:203,entityType:kind==='INTERNO'?'Proveedor':'Cliente',entityId:kind==='INTERNO'?10:c.customer_id,departmentId:c.department_id,costCenterId:c.cost_center_id,concept:'Synthetic UP request detail',amount:25}));
   const result=await value('select pr_save($1)value',[{type:'OTROS',currencyId:1,plannedDate:'2026-10-31',concept:'Synthetic UP request '+(++sequence),lines}]);
   // The save API need not return a flat version. Observe the protected detail
   // before a transition so stale-version tests use an actual integer version.
   const detail=await value('select pr_detail($1)value',[{id:result.id}]);assert.ok(Number.isInteger(detail.header.version));
   return{...result,version:detail.header.version};
  }
  async function transition(id,action,reason='Synthetic UP decision'){const detail=await value('select pr_detail($1)value',[{id}]);return value('select pr_transition($1)value',[{id,version:detail.header.version,transition:action,reason}]);}
  async function submit(centers,kind='CLIENTE'){const request=await save(centers,kind);await transition(request.id,'SUBMIT');return request;}
  async function state(id){await owner();const header=await value('select to_jsonb(h)value from solicitudes_pago h where id=$1',[id]);const instance=await value("select to_jsonb(i)value from wf_instances i where entity_type='PAYMENT_REQUEST'and entity_id=$1",[id]);const steps=instance?(await db.query('select *from wf_instance_steps where instance_id=$1 order by nivel',[instance.id])).rows:[];const decisions=instance?(await db.query('select d.*from wf_step_decisions d join wf_instance_steps s on s.id=d.step_id where s.instance_id=$1 order by s.nivel,d.usuario_id',[instance.id])).rows:[];const notices=instance?(await db.query('select usuario_id from wf_notifications where instance_id=$1 order by id',[instance.id])).rows.map(r=>r.usuario_id):[];const jobs=instance?(await db.query('select recipient_user_id,approval_level,status from expense_approval_email_outbox where instance_id=$1 order by approval_level,id',[instance.id])).rows:[];const history=instance?(await db.query('select *from wf_historial_logs where instance_id=$1 order by id',[instance.id])).rows:[];return{header,instance,steps,decisions,notices,jobs,history};}
  async function reassign(current,next,ids,all=false,company=1){return value('select up_reassign_cost_centers($1)value',[{subsidiary_id:company,current_approver_id:current,new_approver_id:next,reassign_all:all,cost_center_ids:ids}]);}
  await owner();return{db,boundary,audit,owner,value,assume,center,save,submit,transition,state,reassign,
   async close(){try{await db.close();}finally{await boundary.close();}}
  };
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

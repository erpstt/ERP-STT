import assert from 'node:assert/strict';
import {test,describe} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
import {
 setupGlobalFinancialMasterSecurity,captureGlobalFinancialMasterSchema,
 assumeGlobalFinancialUser,financialMasterResources,authId,authSession,
 setupCurrentGlobalFinancialMasterSecurity,captureCurrentFinancialCompatibility,captureCurrentFinancialCompatibilityState
} from './fixtures/setup-global-financial-master-security.mjs';

assertIsolatedTestArgs();
const db=new PGlite();
let baseline;
test.before(async()=>{baseline=await setupGlobalFinancialMasterSecurity(db);});
test.after(()=>db.close());
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const value=async(sql,args=[])=>(await rows(sql,args))[0]?.value;
async function reset(t){await db.exec('reset role;begin');t.after(async()=>{await db.exec('rollback');await db.exec('reset role');});}
async function rejected(work,code='42501'){
 await db.exec('savepoint expected_rejection');
 try{await assert.rejects(work,error=>error?.code===code);}
 finally{await db.exec('rollback to expected_rejection;release expected_rejection');}
}
async function blockedMutation(sql,args=[]){
 await db.exec('savepoint blocked_mutation');
 try{
  try{assert.deepEqual(await rows(sql,args),[],'A denied RLS mutation must not return or change a row');}
  catch(error){if(error?.code!=='42501')throw error;}
 }finally{await db.exec('rollback to blocked_mutation;release blocked_mutation');}
}
const allowed=(key,action='view')=>value('select global_financial_master_private.allowed($1,$2) value',[key,action]);
const fixtures={
 account_group:{columns:['group_code','group_name','category','level','nature','financial_statement'],data:label=>['SYN-'+label,'Synthetic '+label,'Activo',1,'Deudora','Balance General'],change:'group_name'},
 banks:{columns:['bank_code','bank_name','country_id'],data:label=>['SYN-'+label,'Synthetic '+label,1],change:'bank_name'},
 payment_methods:{columns:['method_code','method_name','category','requires_bank_account','description'],data:label=>['SYN-'+label,'Synthetic '+label,'Synthetic',false,'Synthetic '+label],change:'method_name'},
 payment_terms:{columns:['term_name','days_due','discount_days','discount_percentage'],data:label=>['Synthetic '+label,30,10,2],change:'term_name'}
};
async function insert(resource,label,extra={}){
 const f=fixtures[resource.table],columns=[...f.columns,...Object.keys(extra)],values=[...f.data(label),...Object.values(extra)];
 const result=await rows('insert into '+resource.table+'('+columns.join(',')+')values('+values.map((_,i)=>'$'+(i+1)).join(',')+')returning '+resource.id,values);
 assert.equal(result.length,1);
 return Number(result[0][resource.id]);
}
async function assertInvisible(){
 for(const resource of financialMasterResources){
  assert.equal(await allowed(resource.key),false,resource.key);
  assert.deepEqual(await rows('select '+resource.id+' from '+resource.table),[],resource.table);
 }
}

test('migration preserves real schema, triggers, NOT VALID constraints, service ACL, identity sequence definitions and existing matrix',async()=>{
 assert.deepEqual(await captureGlobalFinancialMasterSchema(db),baseline);
 assert.equal(await value("select count(*)::int value from pg_constraint where conrelid='account_group'::regclass and not convalidated"),3);
 assert.equal(await value("select count(*)::int value from pg_attribute where attrelid=any(array['account_group'::regclass,'banks'::regclass,'payment_methods'::regclass,'payment_terms'::regclass])and attidentity='a'"),4);
 assert.equal(await value("select position('legacy:all' in prosrc)=0 value from pg_proc where oid='security_assert_role_access(text,text)'::regprocedure"),true);
});

test('four real CRUD policy sets replace permissive true policies and remain scoped to authenticated clients',async()=>{
 const policies=await rows("select tablename,cmd,roles,qual,with_check from pg_policies where schemaname='public'and tablename=any($1)order by tablename,cmd",[financialMasterResources.map(item=>item.table)]);
 assert.equal(policies.length,16);
 for(const resource of financialMasterResources){
  const own=policies.filter(policy=>policy.tablename===resource.table);
  assert.deepEqual(own.map(policy=>policy.cmd),['DELETE','INSERT','SELECT','UPDATE']);
  for(const policy of own){
   assert.deepEqual(policy.roles,['authenticated']);
   assert.notEqual(policy.qual,'true');assert.notEqual(policy.with_check,'true');
  }
 }
});

test('view-plus-create roles insert all four ALWAYS identities without direct sequence privilege and receive real human audit stamps',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,11);
 for(const resource of financialMasterResources){
  assert.equal(await value("select has_sequence_privilege('authenticated',$1,'USAGE') value",[resource.table+'_'+resource.id+'_seq']),false);
  const id=await insert(resource,'creator-'+resource.table);
  const created=(await rows('select created_by_email,created_by_name,actor_type,actor_source,execution_context_id from '+resource.table+' where '+resource.id+'=$1',[id]))[0];
  assert.deepEqual(created,{created_by_email:'synthetic-1@example.invalid',created_by_name:'Synthetic User',actor_type:'HUMAN',actor_source:'Synthetic financial fixture',execution_context_id:'synthetic-financial-1'});
 }
 await db.exec('reset role');
 assert.equal(await value("select count(*)::int value from audit_log where user_id=1 and action='CREACION'and entity_type=any($1)",[financialMasterResources.map(item=>item.table)]),4);
});

test('view-only roles read the global masters but cannot insert, update or delete any master',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,2);
 for(const resource of financialMasterResources){
  assert.ok((await rows('select '+resource.id+' from '+resource.table)).length>0);
  await rejected(()=>insert(resource,'viewer-'+resource.table));
  await blockedMutation('update '+resource.table+' set '+fixtures[resource.table].change+'=$1 where '+resource.id+'=100 returning '+resource.id,['Denied viewer']);
  await blockedMutation('delete from '+resource.table+' where '+resource.id+'=200 returning '+resource.id);
 }
});

test('write bits without the matching view permission cannot expose or mutate global master data',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,3);await assertInvisible();
 for(const resource of financialMasterResources){
  await rejected(()=>insert(resource,'blind-'+resource.table));
  await blockedMutation('update '+resource.table+' set '+fixtures[resource.table].change+'=$1 where '+resource.id+'=100 returning '+resource.id,['Denied blind']);
  await blockedMutation('delete from '+resource.table+' where '+resource.id+'=200 returning '+resource.id);
 }
 await db.exec('reset role');assert.equal(await value("select bank_name value from banks where bank_id=100"),'Synthetic Bank One');
});

test('an assigned full editor can create, update and delete each master through real grants and RLS',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db);
 for(const resource of financialMasterResources){
  const id=await insert(resource,'editor-'+resource.table);
  const updated=await rows('update '+resource.table+' set '+fixtures[resource.table].change+'=$1 where '+resource.id+'=$2 returning '+resource.id,['Edited '+resource.table,id]);
  assert.equal(updated.length,1);
  assert.equal((await rows('delete from '+resource.table+' where '+resource.id+'=$1 returning '+resource.id,[id])).length,1);
 }
});

test('group edits always require chart view and edit, including unchanged FX and inactive flags',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,6);
 assert.equal(await allowed('banking:banks','edit'),true);
 assert.equal(await allowed('accounting:account-groups','edit'),false);
 for(const assignment of["group_name='Denied group rename'","pending_fx_revaluation=false","is_inactive=false"]){
  await blockedMutation('update account_group set '+assignment+' where group_id=100 returning group_id');
 }
 await db.exec('reset role');
 assert.equal(await value("select group_name value from account_group where group_id=100"),'Synthetic parent');
 assert.equal(await value("select pending_fx_revaluation value from chart_accounts where account_id=1000"),false);
});

test('chart view alone does not satisfy the unconditional chart edit coupling',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,10);
 assert.equal(await allowed('accounting:account-groups','view'),true);
 assert.equal(await allowed('accounting:account-groups','edit'),false);
 await blockedMutation('update account_group set pending_fx_revaluation=false where group_id=100 returning group_id');
});

test('group create needs its own view/create grant without demanding chart edit permissions',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,7);
 const resource=financialMasterResources[0];
 const id=await insert(resource,'group-creator',{pending_fx_revaluation:true});
 assert.equal(await value('select pending_fx_revaluation value from account_group where group_id=$1',[id]),true);
 await blockedMutation('update account_group set group_name=$1 where group_id=$2 returning group_id',['Denied creator',id]);
 await blockedMutation('delete from account_group where group_id=$1 returning group_id',[id]);
});

test('group delete additionally requires direct group edit even when view/delete bits exist',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,8);
 assert.equal(await allowed('accounting:account-groups','view'),true);
 assert.equal(await allowed('accounting:account-groups','delete'),false);
 await blockedMutation('delete from account_group where group_id=200 returning group_id');
});

test('group delete with group edit succeeds without chart edit and preserves the real FK SET NULL action',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,9);
 assert.equal(await allowed('accounting:account-groups','edit'),false);
 assert.equal(await allowed('accounting:account-groups','delete'),true);
 assert.deepEqual(await rows('delete from account_group where group_id=200 returning group_id'),[{group_id:200}]);
 assert.equal(await value('select parent_id value from account_group where group_id=201'),null);
 await db.exec('reset role');
 assert.equal(await value("select count(*)::int value from audit_log where user_id=1 and action='MODIFICACION'and entity_type='account_group'and entity_id=201"),1);
});

test('existing foreign keys still reject deletion of referenced groups, banks, payment methods and terms',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db);
 for(const resource of financialMasterResources)await rejected(()=>rows('delete from '+resource.table+' where '+resource.id+'=100 returning '+resource.id),'23503');
});

test('approved group FX and inactive changes retain actual cascades into direct accounts and descendants with audit attribution',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db);
 assert.deepEqual(await rows('update account_group set pending_fx_revaluation=true where group_id=100 returning group_id'),[{group_id:100}]);
 await db.exec('reset role');
 assert.equal(await value('select pending_fx_revaluation value from chart_accounts where account_id=1000'),true);
 assert.equal(await value('select pending_fx_revaluation value from chart_accounts where account_id=1001'),false);
 await db.exec('set role authenticated');
 assert.deepEqual(await rows('update account_group set is_inactive=true where group_id=100 returning group_id'),[{group_id:100}]);
 assert.equal(await value('select is_inactive value from account_group where group_id=101'),true);
 await db.exec('reset role');
 assert.deepEqual((await rows('select is_inactive from chart_accounts order by account_id')).map(row=>row.is_inactive),[true,true]);
 assert.ok(await value("select count(*)::int value from audit_log where user_id=1 and action='MODIFICACION'and entity_type='account_group'")>=3);
});

test('identity, device and Auth-session mismatches cannot access otherwise global masters',async t=>{
 await reset(t);
 for(const [device,session]of[[2,authSession(1)],[1,authSession(2)],[1,'22222222-0000-4000-8000-000000000001']]){
  await assumeGlobalFinancialUser(db,1,1,1,device,session);await assertInvisible();
 }
 await assumeGlobalFinancialUser(db);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:authId(2),email:'synthetic-1@example.invalid',session_id:authSession(1),role:'authenticated'})]);
 await assertInvisible();
 await assumeGlobalFinancialUser(db);await db.query("select set_config('request.headers','{}',false)");await assertInvisible();
});

test('missing identity, unassigned active roles and legacy-only permissions cannot confer global access',async t=>{
 await reset(t);
 await db.query("select set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");await db.exec('set role authenticated');await assertInvisible();
 await assumeGlobalFinancialUser(db,1,5);await assertInvisible();
 await assumeGlobalFinancialUser(db,2,4);await assertInvisible();
});

test('active-company authorization and status remain mandatory, including for central administrators',async t=>{
 await reset(t);
 await assumeGlobalFinancialUser(db,1,1,999);await assertInvisible();
 await db.exec('reset role;insert into user_subsidiaries(user_id,subsidiary_id)values(1,3)');
 await assumeGlobalFinancialUser(db,1,1,3);await assertInvisible();
 await assumeGlobalFinancialUser(db,4,5,999);await assertInvisible();
 await assumeGlobalFinancialUser(db);
 await db.exec('reset role;delete from user_company_sessions where user_id=1;set role authenticated');await assertInvisible();
});

test('expired ERP/Auth sessions and inactive ERP users lose all four master views',async t=>{
 await reset(t);
 for(const invalidate of[
  "update sessions set expires_at=now()-interval '1 second'where user_id=1",
  "update auth.sessions set not_after=now()-interval '1 second'where user_id='"+authId(1)+"'",
  'update users set is_active=false where user_id=1'
 ]){
  await db.exec('reset role;savepoint invalid_context');await assumeGlobalFinancialUser(db);
  await db.exec('reset role;'+invalidate+';set role authenticated');await assertInvisible();
  await db.exec('reset role;rollback to invalid_context;release invalid_context');
 }
});

test('valid authorized company choices preserve global master reads rather than introducing subsidiary ownership',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db,1,2,1);
 const first=await rows('select bank_id from banks order by bank_id');
 await assumeGlobalFinancialUser(db,1,2,2);
 assert.deepEqual(await rows('select bank_id from banks order by bank_id'),first);
 assert.equal(first.length,2);
 await assumeGlobalFinancialUser(db,4,5,2);
 assert.equal(await allowed('accounting:account-groups','edit'),true);
 assert.equal((await rows('select group_id from account_group')).length,5);
});

test('public and anonymous clients cannot use table grants, helper execution or direct sequence operations',async t=>{
 await reset(t);
 await db.exec('create role p91_public_only');
 for(const role of['anon','p91_public_only']){
  await db.exec('reset role;set role '+role);
  for(const resource of financialMasterResources){
   await rejected(()=>rows('select * from '+resource.table));
   await rejected(()=>insert(resource,'anonymous-'+resource.table));
  }
  await rejected(()=>allowed('banking:banks'));
 }
 await assumeGlobalFinancialUser(db);
 for(const resource of financialMasterResources){
  const sequence=resource.table+'_'+resource.id+'_seq';
  for(const expression of["nextval('"+sequence+"')","currval('"+sequence+"')","setval('"+sequence+"',9000)"])await rejected(()=>rows('select '+expression));
 }
});

test('column ACLs reject spoofed audit attribution and explicit identity inserts or updates even for a fully authorized editor',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db);
 for(const resource of financialMasterResources){
  await rejected(()=>insert(resource,'spoof-'+resource.table,{created_by_email:'forged@example.invalid'}));
  await rejected(()=>rows('update '+resource.table+" set updated_actor_source='forged' where "+resource.id+'=100 returning '+resource.id));
  assert.equal(await value("select has_column_privilege('authenticated',$1,$2,'UPDATE') value",[resource.table,resource.id]),false);
  await rejected(()=>rows('update '+resource.table+' set '+resource.id+'=DEFAULT where '+resource.id+'=100 returning '+resource.id));
  const f=fixtures[resource.table],values=f.data('identity-'+resource.table);
  await rejected(()=>rows('insert into '+resource.table+'('+[resource.id,...f.columns].join(',')+')overriding system value values('+[9000,...values].map((_,i)=>'$'+(i+1)).join(',')+')returning '+resource.id,[9000,...values]));
 }
});

test('private helpers expose only the allowlisted boolean RLS capability to authenticated callers',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db);
 assert.equal(await value("select has_function_privilege('authenticated','global_financial_master_private.allowed(text,text)','EXECUTE') value"),true);
 assert.equal(await value("select has_function_privilege('authenticated','global_financial_master_private.enter(text,text)','EXECUTE') value"),false);
 assert.equal(await value("select has_function_privilege('anon','global_financial_master_private.allowed(text,text)','EXECUTE') value"),false);
 for(const[key,action]of[['core:countries','view'],['banking:banks','truncate'],['banking:banks','VIEW'],['unknown','delete']])assert.equal(await allowed(key,action),false);
 await rejected(()=>rows("select global_financial_master_private.enter('banking:banks','view')"));
});

test('service table CRUD and sequence rights remain usable without a human session and preserve real SYSTEM_JOB attribution',async t=>{
 await reset(t);await db.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false),set_config('request.headers','{}',false)");await db.exec('set role service_role');
 for(const resource of financialMasterResources){
  const id=await insert(resource,'service-'+resource.table);
  assert.equal(await value('select actor_type value from '+resource.table+' where '+resource.id+'=$1',[id]),'SYSTEM_JOB');
  assert.equal((await rows('update '+resource.table+' set '+fixtures[resource.table].change+'=$1 where '+resource.id+'=$2 returning '+resource.id,['Service updated',id])).length,1);
  assert.equal((await rows('delete from '+resource.table+' where '+resource.id+'=$1 returning '+resource.id,[id])).length,1);
  assert.equal(await value("select has_sequence_privilege('service_role',$1,'USAGE,SELECT,UPDATE') value",[resource.table+'_'+resource.id+'_seq']),true);
 }
});

test('original numeric, enum, uniqueness and FK constraints remain effective for newly authorized rows',async t=>{
 await reset(t);await assumeGlobalFinancialUser(db);
 await rejected(()=>rows("insert into payment_terms(term_name,days_due)values('Synthetic negative',-1)"),'23514');
 await rejected(()=>rows("insert into payment_terms(term_name,discount_percentage)values('Synthetic excessive',101)"),'23514');
 await rejected(()=>rows("insert into account_group(group_code,group_name,category,level,nature,financial_statement)values('SYN-INVALID','Synthetic','Invalid',1,'Deudora','Balance General')"),'23514');
 await rejected(()=>rows("insert into banks(bank_code,bank_name,country_id)values('SYN-INVALID','Synthetic',999)"),'23503');
 await rejected(()=>rows("insert into payment_methods(method_code,method_name,category,requires_bank_account,description)values('SYN-CASH','Synthetic duplicate','Synthetic',false,'Synthetic')"),'23505');
});

describe('P91 on the committed current FX-override producers and private bank-code FK',()=>{
 let current,currentBaseline;
 const currentRows=async(sql,args=[])=>(await current.query(sql,args)).rows;
 const currentValue=async(sql,args=[])=>(await currentRows(sql,args))[0]?.value;
 test.before(async()=>{current=new PGlite();currentBaseline=await setupCurrentGlobalFinancialMasterSecurity(current);});
 test.after(()=>current?.close());
 test.beforeEach(()=>current.exec('reset role;begin'));
 test.afterEach(()=>current.exec('rollback;reset role'));

 test('P91 preserves the current producer definitions, override column, private NO ACTION FK, ACL and synthetic posted movements',async()=>{
  assert.deepEqual(await captureGlobalFinancialMasterSchema(current),currentBaseline.baseline);
  const schema=await captureCurrentFinancialCompatibility(current);
  assert.deepEqual(schema,currentBaseline.compatibility.schema);
  assert.deepEqual(await captureCurrentFinancialCompatibilityState(current),currentBaseline.compatibility.state);
  const reference=schema.bankReferences.find(row=>row.conname==='bolivariano_bank_codes_bank_id_fkey');
  assert.ok(reference);assert.equal(reference.confdeltype,'a');assert.equal(reference.confupdtype,'a');
  assert.equal(reference.convalidated,true);assert.equal(reference.condeferrable,false);assert.equal(reference.condeferred,false);
  assert.ok(schema.objects.some(row=>row.table_name==='chart_accounts'&&row.column_name==='pending_fx_revaluation_override'&&row.type==='boolean'));
  for(const acl of schema.privateClientAcl)for(const key of['schema_usage','table_select','table_insert','table_update','table_delete'])assert.equal(acl[key],false);
 });

 test('current group edits still require chart view and edit before any override, audit or movement can change',async()=>{
  const before=await captureCurrentFinancialCompatibilityState(current);
  for(const role of[6,10]){
   await assumeGlobalFinancialUser(current,1,role);
   assert.equal(await currentValue("select global_financial_master_private.allowed('accounting:account-groups','edit') value"),false);
   for(const assignment of["group_name='Denied current group rename'",'pending_fx_revaluation=false','pending_fx_revaluation=true','is_inactive=false','is_inactive=true']){
    assert.deepEqual(await currentRows('update account_group set '+assignment+' where group_id=100 returning group_id'),[]);
   }
   await current.exec('reset role');
   assert.deepEqual(await captureCurrentFinancialCompatibilityState(current),before);
  }
 });

 test('authorized group FX changes preserve explicit inclusion/exclusion, cascade only inherited direct accounts and retain inactive cascades without moving posted amounts',async()=>{
  const movements=(await captureCurrentFinancialCompatibilityState(current)).movements;
  await assumeGlobalFinancialUser(current);
  for(const flag of[true,false]){
   assert.deepEqual(await currentRows('update account_group set pending_fx_revaluation=$1 where group_id=100 returning group_id',[flag]),[{group_id:100}]);
   await current.exec('reset role');
   const accounts=await currentRows('select account_id,pending_fx_revaluation,pending_fx_revaluation_override from chart_accounts order by account_id');
   assert.deepEqual(accounts,[
    {account_id:1000,pending_fx_revaluation:flag,pending_fx_revaluation_override:null},
    {account_id:1001,pending_fx_revaluation:false,pending_fx_revaluation_override:null},
    {account_id:1100,pending_fx_revaluation:false,pending_fx_revaluation_override:false},
    {account_id:1101,pending_fx_revaluation:true,pending_fx_revaluation_override:true},
    {account_id:1102,pending_fx_revaluation:false,pending_fx_revaluation_override:null}
   ]);
   assert.deepEqual((await captureCurrentFinancialCompatibilityState(current)).movements,movements);
   await current.exec('set role authenticated');
  }
  assert.deepEqual(await currentRows('update account_group set is_inactive=true where group_id=100 returning group_id'),[{group_id:100}]);
  await current.exec('reset role');
  assert.deepEqual((await currentRows('select is_inactive from chart_accounts order by account_id')).map(row=>row.is_inactive),[true,true,true,true,true]);
  assert.equal(await currentValue('select is_inactive value from account_group where group_id=101'),true);
  assert.deepEqual((await captureCurrentFinancialCompatibilityState(current)).movements,movements);
  assert.ok(await currentValue("select count(*)::int value from audit_log where user_id=1 and action='MODIFICACION'and entity_type='account_group'")>=4);
  assert.deepEqual(await captureCurrentFinancialCompatibility(current),currentBaseline.compatibility.schema);
 });

 test('the current inherited FX producer resolves explicit, inherited and nonmonetary states without changing posted movements',async()=>{
  const movements=(await captureCurrentFinancialCompatibilityState(current)).movements;
  // Exercise the real current trigger as fixture owner. This does not substitute
  // for chart-account RPC authorization or introduce a browser chart write.
  await current.exec('update chart_accounts set pending_fx_revaluation_override=null where account_id=1101');
  assert.deepEqual(await currentRows('select pending_fx_revaluation,pending_fx_revaluation_override from chart_accounts where account_id=1101'),[{pending_fx_revaluation:false,pending_fx_revaluation_override:null}]);
  await current.exec('update chart_accounts set pending_fx_revaluation_override=true where account_id=1101');
  assert.deepEqual(await currentRows('select pending_fx_revaluation,pending_fx_revaluation_override from chart_accounts where account_id=1101'),[{pending_fx_revaluation:true,pending_fx_revaluation_override:true}]);
  await current.exec("update chart_accounts set category='Gasto' where account_id=1101");
  assert.deepEqual(await currentRows('select pending_fx_revaluation,pending_fx_revaluation_override from chart_accounts where account_id=1101'),[{pending_fx_revaluation:false,pending_fx_revaluation_override:null}]);
  assert.deepEqual((await captureCurrentFinancialCompatibilityState(current)).movements,movements);
 });

 test('authorized deletion of a bank referenced only by the current private mapping fails with its exact 23503 FK and leaves every synthetic row unchanged',async()=>{
  const before=await captureCurrentFinancialCompatibilityState(current);
  assert.equal(await currentValue('select count(*)::int value from bank_account where bank_id=200'),0);
  await assumeGlobalFinancialUser(current);
  assert.equal(await currentValue("select global_financial_master_private.allowed('banking:banks','delete') value"),true);
  await current.exec('savepoint current_bank_fk');
  await assert.rejects(()=>currentRows('delete from banks where bank_id=200 returning bank_id'),error=>{
   assert.equal(error?.code,'23503');assert.equal(error?.constraint,'bolivariano_bank_codes_bank_id_fkey');return true;
  });
  await current.exec('rollback to current_bank_fk;release current_bank_fk;reset role');
  assert.deepEqual(await captureCurrentFinancialCompatibilityState(current),before);
  assert.deepEqual(await captureCurrentFinancialCompatibility(current),currentBaseline.compatibility.schema);
 });
});

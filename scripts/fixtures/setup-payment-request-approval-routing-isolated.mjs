import assert from 'node:assert/strict';
import {setupUpApproverRoutingIsolated} from './setup-up-approver-routing-isolated.mjs';

// This complements the frozen UP suite. Import its fixture, never its test
// entrypoint: one real database is constructed and none of its 22 tests run.
export async function setupPaymentRequestApprovalRoutingIsolated(){
 const base=await setupUpApproverRoutingIsolated();
 try{
  await base.owner();
  await base.db.exec(`insert into auth.users(id,email)values('00000000-0000-0000-0000-000000000021','synthetic-blind-routing@example.invalid');
   insert into users(user_id,auth_user_id,email,first_name,last_name,is_active)values(21,'00000000-0000-0000-0000-000000000021','synthetic-blind-routing@example.invalid','Synthetic','Blind recipient',true);
   insert into roles(role_id,role_name,is_system_role)values(591,'Synthetic recipient without request view',false);
   insert into user_roles(user_id,role_id)values(21,591);insert into user_subsidiaries(user_id,subsidiary_id)values(21,1);
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(591,'treasury:payment-requests',false,false,false,false);
  `);
  let serial=0;
  const line=(center,kind='CLIENTE')=>({accountId:203,entityType:kind==='TAX'?'Agencia Tributaria':kind==='INTERNO'?'Proveedor':'Cliente',
   entityId:kind==='TAX'?1:kind==='INTERNO'?10:center.customer_id,departmentId:center.department_id,
   ...(kind==='TAX'?{}:{costCenterId:center.cost_center_id}),concept:'Synthetic complementary routing detail',amount:25});
  async function saveLines(lines){
   await base.assume();const saved=await base.value('select pr_save($1)value',[{type:'OTROS',currencyId:1,plannedDate:'2026-10-31',concept:'Synthetic complementary routing '+(++serial),lines}]);
   const detail=await base.value('select pr_detail($1)value',[{id:saved.id}]);assert.ok(Number.isInteger(detail.header.version));return{...saved,version:detail.header.version};
  }
  async function submitLines(lines){const saved=await saveLines(lines);await base.transition(saved.id,'SUBMIT');return saved;}
  async function decide(id,user,role){await base.assume(user,role);return base.transition(id,'APPROVE');}
  async function financialState(){
   await base.owner();const result={};
   for(const table of ['journal','journal_line','gl_impact','transaction','supplier_payment','supplier_payment_application','supplier_payment_withholding','bank_transaction','bank_check','bank_check_line','bank_account'])result[table]=await base.value('select coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)value from public."'+table+'"t');
   return result;
  }
  return{...base,line,saveLines,submitLines,decide,financialState,blindRecipient:21};
 }catch(error){await base.close();throw error;}
}

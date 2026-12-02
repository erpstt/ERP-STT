import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {setupCompanyMasterSecurity} from './fixtures/setup-company-master-security.mjs';
const db=new PGlite();before(()=>setupCompanyMasterSecurity(db));after(()=>db.close());
async function actor(user=1,role=1){await db.exec('reset role');await db.query("insert into user_role_sessions values('fixture',$1,$2)on conflict(session_id)do update set user_id=$1,role_id=$2",[user,role]);await db.query("insert into user_company_sessions values('fixture',$1,1)on conflict(session_id)do update set user_id=$1,subsidiary_id=1",[user]);await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-'+String(user).padStart(12,'0'),session_id:'fixture'})]);await db.exec('set role authenticated');}
const one=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.data;
const save=(p,id=null)=>one("select save_organization_master('subsidiaries',$1,$2)data",[p,id]);
const company=extra=>({name:'Empresa de demostración',legal_name:'Empresa de demostración SA',tax_id:'SYN-COLLECTIONS',country_id:1,currency_id:1,timezone_id:1,fiscal_calendar_id:9500,is_active:true,is_elimination:false,applies_income_autorent:false,secondary_currency_ids:[2],...extra});
async function tx(t){await db.exec("reset role;begin;update users set first_name='Elena',last_name='Pérez' where user_id=1");t.after(()=>db.exec('reset role;rollback'));await actor();}
async function rejects(fn,code){await db.exec('savepoint denial');try{await assert.rejects(fn,e=>e.code===code);}finally{await db.exec('rollback to denial;release denial');}}

test('selecciona un usuario autorizado, guarda su identidad canónica y teléfono; preserva otros datos y permite quitarlo',async t=>{
 await tx(t);assert.equal(await one('select count(*)::int data from subsidiaries where collections_contact_name is not null or collections_contact_phone is not null or collections_contact_user_id is not null'),0);
 let a=await save(company());a=await save({collections_contact_user_id:1,collections_contact_name:'Nombre falsificado',collections_contact_phone:' +593 (4) 555-0101 ext. 25 ',_revision:a._revision},a.subsidiary_id);
 assert.equal(a.collections_contact_user_id,1);assert.equal(a.collections_contact_name,'Elena Pérez');assert.equal(a.collections_contact_phone,'+593 (4) 555-0101 ext. 25');
 let b=await save(company({tax_id:'SYN-OTHER-COLLECTIONS'}));b=await save({collections_contact_user_id:1,_revision:b._revision},b.subsidiary_id);
 let changed=await save({name:'Empresa renombrada',collections_contact_name:'Otro nombre falsificado',_revision:a._revision},a.subsidiary_id);assert.equal(changed.collections_contact_user_id,1);assert.equal(changed.collections_contact_name,'Elena Pérez');assert.equal(changed.collections_contact_phone,a.collections_contact_phone);
 const detail=await one('select organization_company_detail($1)data',[a.subsidiary_id]);assert.equal(detail.collections_contact_user_id,1);
 changed=await save({collections_contact_user_id:null,collections_contact_name:null,collections_contact_phone:'',_revision:changed._revision},a.subsidiary_id);assert.equal(changed.collections_contact_user_id,null);assert.equal(changed.collections_contact_name,null);assert.equal(changed.collections_contact_phone,null);
 assert.equal((await one('select organization_company_detail($1)data',[b.subsidiary_id])).collections_contact_user_id,1);
});
test('rechaza usuarios inexistentes, inactivos o sin acceso, identidades libres, tipos inválidos y selección antes del alta',async t=>{
 await tx(t);const a=await save(company());
 for(const input of [{collections_contact_user_id:{}},{collections_contact_user_id:-1},{collections_contact_user_id:'bad'},{collections_contact_name:{}},{collections_contact_phone:123},{collections_contact_name:'Nombre libre'}])await rejects(()=>save({...input,_revision:a._revision},a.subsidiary_id),'22023');
 for(const id of [999999,2])await rejects(()=>save({collections_contact_user_id:id,_revision:a._revision},a.subsidiary_id),'42501');
 await db.exec('reset role');await db.query('insert into user_subsidiaries(user_id,subsidiary_id)values(2,$1)',[a.subsidiary_id]);await db.exec('update users set is_active=false where user_id=2');await actor();await rejects(()=>save({collections_contact_user_id:2,_revision:a._revision},a.subsidiary_id),'42501');
 for(const input of [{collections_contact_phone:'1'.repeat(81)},{collections_contact_phone:'123\t456'}])await rejects(()=>save({...input,_revision:a._revision},a.subsidiary_id),'23514');
 await rejects(()=>save(company({tax_id:'SYN-BAD-NEW',collections_contact_user_id:1})),'22023');
 const changed=await save({collections_contact_phone:'555-0123',_revision:a._revision},a.subsidiary_id);await rejects(()=>save({collections_contact_user_id:1,_revision:a._revision},a.subsidiary_id),'55000');
 await actor(1,3);await rejects(()=>save({collections_contact_user_id:1,_revision:changed._revision},a.subsidiary_id),'42501');await actor(3,1);await rejects(()=>one('select organization_company_detail($1)data',[a.subsidiary_id]),'42501');
});
test('contactos anteriores se conservan sin inferir usuarios; una vinculación existente inactiva no bloquea otras ediciones',async t=>{
 await tx(t);let a=await save(company());await db.exec('reset role');await db.query("update subsidiaries set collections_contact_name='Contacto anterior'where subsidiary_id=$1",[a.subsidiary_id]);await actor();a=await one('select organization_company_detail($1)data',[a.subsidiary_id]);a=await save({phone:'555-0100',_revision:a._revision},a.subsidiary_id);assert.equal(a.collections_contact_name,'Contacto anterior');assert.equal(a.collections_contact_user_id,null);
 a=await save({collections_contact_user_id:1,_revision:a._revision},a.subsidiary_id);assert.equal(a.collections_contact_name,'Elena Pérez');
 await db.exec('reset role');await db.query('insert into user_subsidiaries(user_id,subsidiary_id)values(2,$1)',[a.subsidiary_id]);await actor();a=await save({collections_contact_user_id:2,_revision:a._revision},a.subsidiary_id);const savedName=a.collections_contact_name;await db.exec('reset role;update users set is_active=false where user_id=2');await actor();a=await save({collections_contact_phone:'555-0199',_revision:a._revision},a.subsidiary_id);assert.equal(a.collections_contact_user_id,2);assert.equal(a.collections_contact_name,savedName);
 a=await save({collections_contact_user_id:null,_revision:a._revision},a.subsidiary_id);assert.equal(a.collections_contact_name,null);
});

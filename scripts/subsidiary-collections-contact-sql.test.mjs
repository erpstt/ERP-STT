import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {setupCompanyMasterSecurity} from './fixtures/setup-company-master-security.mjs';
const db=new PGlite();before(()=>setupCompanyMasterSecurity(db));after(()=>db.close());
async function actor(user=1,role=1){await db.exec('reset role');await db.query("insert into user_role_sessions values('fixture',$1,$2)on conflict(session_id)do update set user_id=$1,role_id=$2",[user,role]);await db.query("insert into user_company_sessions values('fixture',$1,1)on conflict(session_id)do update set user_id=$1,subsidiary_id=1",[user]);await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-'+String(user).padStart(12,'0'),session_id:'fixture'})]);await db.exec('set role authenticated');}
const one=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.data;
const save=(p,id=null)=>one("select save_organization_master('subsidiaries',$1,$2)data",[p,id]);
const company=extra=>({name:'Empresa de demostración',legal_name:'Empresa de demostración SA',tax_id:'SYN-COLLECTIONS',country_id:1,currency_id:1,timezone_id:1,fiscal_calendar_id:9500,is_active:true,is_elimination:false,applies_income_autorent:false,secondary_currency_ids:[2],...extra});
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('reset role;rollback'));await actor();}
async function rejects(fn,code){await db.exec('savepoint denial');try{await assert.rejects(fn,e=>e.code===code);}finally{await db.exec('rollback to denial;release denial');}}
test('campos opcionales conservan datos existentes y se guardan por subsidiaria con nombre y teléfono completos',async t=>{
 await tx(t);assert.equal(await one('select count(*)::int data from subsidiaries where collections_contact_name is not null or collections_contact_phone is not null'),0);
 const a=await save(company({collections_contact_name:'  Elena Pérez  ',collections_contact_phone:' +593 (4) 555-0101 ext. 25 '}));assert.equal(a.collections_contact_name,'Elena Pérez');assert.equal(a.collections_contact_phone,'+593 (4) 555-0101 ext. 25');
 const b=await save(company({tax_id:'SYN-OTHER-COLLECTIONS',collections_contact_name:'Otro contacto'}));
 let changed=await save({name:'Empresa renombrada',_revision:a._revision},a.subsidiary_id);assert.equal(changed.collections_contact_name,'Elena Pérez');assert.equal(changed.collections_contact_phone,a.collections_contact_phone);
 const detail=await one('select organization_company_detail($1)data',[a.subsidiary_id]);assert.equal(detail.collections_contact_phone,a.collections_contact_phone);
 changed=await save({collections_contact_name:' ',collections_contact_phone:'',_revision:changed._revision},a.subsidiary_id);assert.equal(changed.collections_contact_name,null);assert.equal(changed.collections_contact_phone,null);
 assert.equal((await one('select organization_company_detail($1)data',[b.subsidiary_id])).collections_contact_name,'Otro contacto');
});
test('validación de tipos, límites y controles; permisos y revisión obsoleta siguen vigentes',async t=>{
 await tx(t);const a=await save(company({collections_contact_name:'Nombre válido'}));
 for(const input of [{collections_contact_name:{}},{collections_contact_phone:123}])await rejects(()=>save({...input,_revision:a._revision},a.subsidiary_id),'22023');
 for(const input of [{collections_contact_name:'x'.repeat(251)},{collections_contact_phone:'1'.repeat(81)},{collections_contact_name:'Nombre\nInválido'},{collections_contact_phone:'123\t456'}])await rejects(()=>save({...input,_revision:a._revision},a.subsidiary_id),'23514');
 const changed=await save({collections_contact_phone:'555-0123',_revision:a._revision},a.subsidiary_id);await rejects(()=>save({collections_contact_name:'Obsoleto',_revision:a._revision},a.subsidiary_id),'55000');
 await actor(1,3);await rejects(()=>save({collections_contact_name:'No autorizado',_revision:changed._revision},a.subsidiary_id),'42501');
 await actor(3,1);await rejects(()=>one('select organization_company_detail($1)data',[a.subsidiary_id]),'42501');
});

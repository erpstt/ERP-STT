import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {setupEntityBankAccounts,assumeBankActor} from './fixtures/setup-entity-bank-accounts.mjs';
import {bolivarianoMigration} from './fixtures/setup-bolivariano-payment-batches.mjs';

test('proveedores guardan C/R/P y conservan identificaciones anteriores, permisos y revisión',async t=>{
  const db=new PGlite();t.after(()=>db.close());await setupEntityBankAccounts(db);
  await db.exec("reset role;create table public.bank_payment_formats(file_extension text constraint bank_payment_formats_file_extension_check check(file_extension in('.txt','.csv','.xml')));alter table public.suppliers add constraint suppliers_payment_id_type_allowed check(payment_id_type is null or payment_id_type in('F','J','DIMEX','NITE'))");
  const writer=async()=>(await db.query("select oid,proacl::text from pg_proc where oid='entity_master_private.save_entity_master(text,jsonb,bigint)'::regprocedure")).rows[0];
  const before=await writer();
  const migration=await readFile(new URL('../supabase/migrations/'+bolivarianoMigration,import.meta.url),'utf8');
  await db.exec('begin');await db.exec(migration.slice(0,migration.indexOf('create table payment_batch_private.bolivariano_settings')));await db.exec('commit');
  assert.deepEqual(await writer(),before);
  await assumeBankActor(db);
  const payload=type=>({company_name:'Identificación '+type,tax_id:'SYN-ID-'+type,supplier_type:'Empresa',subsidiary_ids:[1],currency_ids:[1],withholding_rules:[],payment_id_type:type});
  const save=async(p,id=null)=>(await db.query("select save_entity_master('suppliers',$1,$2) data",[p,id])).rows[0].data;
  for(const type of ['F','J','DIMEX','NITE','C','R','P']){
    const created=await save(payload(type));assert.equal(created.payment_id_type,type);
    const changed=await save({...payload(type),company_name:'Actualizado '+type,_revision:created._revision},created.supplier_id);
    assert.equal(changed.payment_id_type,type);assert.notEqual(changed._revision,created._revision);
  }
  await assert.rejects(save(payload('INVALID')),e=>e.code==='22023');
  await assumeBankActor(db,1,3);
  await assert.rejects(save({...payload('R'),tax_id:'SYN-DENIED'}),e=>e.code==='42501');
});

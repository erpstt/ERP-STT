import assert from 'node:assert/strict';
import{readFile}from'node:fs/promises';
import{setupSalesInvoiceNumberIntegrityIsolated}from'./setup-sales-invoice-number-integrity-isolated.mjs';
const read=async name=>(await readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8')).replace(/\r\n/g,'\n');
export async function setupBankDepositRollbackIsolated(){
 const base=await setupSalesInvoiceNumberIntegrityIsolated(),db=base.db;
 try{
  await base.owner();await db.exec('begin');assert.equal(await base.value("select to_regnamespace('bank_deposit_private')is null value"),true);
  const fingerprint=async()=>(await db.query(`select p.oid::int oid,n.nspname,p.proname,md5(p.prosrc)body,p.prosecdef,p.proconfig,p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('sales_invoice_private','sequence_security_private')or p.oid in('public.next_transaction_number(bigint,bigint)'::regprocedure,'public.sync_journal_gl_impacts(bigint)'::regprocedure,'public.sync_journal_gl_impacts_trigger()'::regprocedure)order by p.oid`)).rows;
  const prior=await fingerprint();
  const triggerFingerprint=async()=>(await db.query("select oid::int oid,tgfoid::int function_oid,tgname,tgtype,tgenabled,tgqual::text predicate from pg_trigger where not tgisinternal and tgrelid='journal_line'::regclass and tgname='journal_line_gl_impact_sync'")).rows;
  const inheritedTrigger=await triggerFingerprint();assert.equal(inheritedTrigger.length,1);

  // Complete the empty synthetic header using the fields of the real base DDL;
  // historical permissive policies and unrelated financial data are excluded.
  assert.equal(await base.value('select count(*)::int value from bank_deposit'),0);
  await db.exec(`alter table bank_deposit add column deposit_number text not null unique,
   add column bank_account_id bigint not null references bank_account,
   add column deposit_date date not null,add column total_amount numeric(24,6)not null check(total_amount>0);
   alter table bank_deposit add foreign key(customer_payment_id)references customer_payment;
   create table if not exists payment_methods(payment_method_id bigint primary key);insert into payment_methods(payment_method_id)values(1)on conflict do nothing;
   create table if not exists bank_reconciliation(bank_account_id bigint,reconciliation_date date,status text);
   alter table bank_reconciliation add column if not exists reconciliation_date date,add column if not exists status text;
   alter table fiscal_periods add column if not exists period_name text;update fiscal_periods set period_name='Synthetic deposit period';
   insert into transaction_types(transaction_type_id,abbreviation,name)values(61,'DEP_BAN','Synthetic bank deposit');
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values
    (1,'banking:bank-deposits',true,true,true,true),(2,'banking:bank-deposits',true,true,false,false),(3,'banking:bank-deposits',true,false,false,false);
   insert into locations(location_id,name,subsidiary_id,country_id)values(850,'Synthetic shared deposit location',2,1),(851,'Synthetic foreign deposit location',2,1);
   insert into location_subsidiaries values(850,1);
  `);
  await base.maintenance(()=>db.exec("insert into number_sequences(scope_type,transaction_type_id,subsidiary_id,prefix,suffix,current_number,padding_length,allow_manual_update)values('Transacción',61,1,'DEP_BAN-',null,0,8,false)"));
  await base.owner();
  // Absent entry points: actual originals once, then their current wrappers.
  for(const name of ['20260902130000_bank_deposit_transaction.sql','20260902150000_manage_bank_deposits.sql','20261031024434_secure_bank_deposits.sql','20261103190154_bank_deposit_period_references.sql','20261103192814_bank_deposit_shared_locations.sql'])await db.exec(await read(name));
  const precision=await read('20261105185448_enforce_bank_base_currency_rate_and_check_location.sql');
  const oneKind="foreach kind in array array['check','deposit']loop";assert.equal(precision.split(oneKind).length,2);
  // Select the deposit branch while preserving the actual DO and MD5 guard.
  const normalized=(await db.query("select pg_get_functiondef('bank_deposit_private.validate_payload(jsonb,bigint,bigint)'::regprocedure)d")).rows[0].d.replace(/\r\n/g,'\n');await db.exec(normalized);
  await db.exec(precision.replace(oneKind,"foreach kind in array array['deposit']loop"));
  const lookup=await read('20261026194500_optimize_journal_csv_lookups.sql');
  const glTrigger=lookup.match(/create or replace function (?:public\.)?sync_journal_gl_impacts_trigger\([\s\S]*?end\s*\$\$;/i);assert.ok(glTrigger);
  // The inherited current GL trigger is already installed. Verify its actual
  // source and metadata without recreating the function or adding a trigger.
  const expectedTriggerBody=glTrigger[0].match(/\bas\s*\$\$([\s\S]*?)\$\$;/i)?.[1];assert.ok(expectedTriggerBody);
  const actualTrigger=(await db.query("select prosrc,prosecdef from pg_proc where oid='public.sync_journal_gl_impacts_trigger()'::regprocedure")).rows[0];
  assert.equal(actualTrigger.prosrc.replace(/\r\n/g,'\n'),expectedTriggerBody);assert.equal(actualTrigger.prosecdef,true);
  assert.deepEqual(await triggerFingerprint(),inheritedTrigger);
  assert.equal(await base.value("select count(*)::int value from pg_trigger where not tgisinternal and tgrelid='journal_line'::regclass and tgfoid='public.sync_journal_gl_impacts_trigger()'::regprocedure"),1);
  assert.equal(await base.value("select count(*)::int value from pg_trigger where not tgisinternal and tgrelid='journal_line'::regclass and tgname='journal_line_gl_impact_sync'and tgfoid='public.sync_journal_gl_impacts_trigger()'::regprocedure and tgtype=29 and tgenabled='O'"),1);
  assert.deepEqual(await fingerprint(),prior);
  const payload=()=>({bank_reference:'SYNTHETIC-DEPOSIT',bank_account_id:1,currency_id:1,exchange_rate:1,deposit_date:'2026-10-15',fiscal_period_id:10,location_id:1,memo:'Synthetic isolated bank deposit',lines:[{amount:100,account_id:103,payment_method_id:1,note:'Synthetic counterpart'}]});
  const tables=['bank_deposit','bank_deposit_line','bank_account','bank_transaction','transaction','journal','journal_line','gl_impact','journal_support','number_sequences','sequence_security_private.contexts'];
  const snapshot=async()=>{await base.owner();const state={};for(const table of tables){const qualified=table.includes('.')?table:'public."'+table+'"';state[table]=(await db.query('select count(*)::int n,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from '+qualified+' t')).rows[0];}return state;};
  const counter=async()=>{await base.owner();return base.value('select current_number::text value from number_sequences where transaction_type_id=61 and subsidiary_id=1');};
  await base.owner();await db.exec('commit');return{...base,payload,snapshot,counter,tables,protectedFingerprint:prior,
   save:(p=payload())=>base.value('select public.save_bank_deposit($1::jsonb)value',[p]),
   async posted(id){await base.owner();return(await db.query(`select d.deposit_id,d.deposit_number,d.total_amount::text total,d.bank_account_id,d.subsidiary_id,d.journal_id,j.transaction_id,j.journal_number,t.tran_number,b.balance::text balance,
    (select count(*)::int from bank_deposit_line where deposit_id=d.deposit_id)lines,
    (select sum(debit_amount)::text from gl_impact where transaction_id=t.transaction_id)debit,
    (select sum(credit_amount)::text from gl_impact where transaction_id=t.transaction_id)credit,
    (select count(*)::int from bank_transaction where transaction_id=t.transaction_id and tran_type='DEP_BAN')bank_movements
    from bank_deposit d join journal j using(journal_id)join "transaction"t on t.transaction_id=j.transaction_id join bank_account b on b.bank_account_id=d.bank_account_id where d.deposit_id=$1`,[id])).rows[0];}
  };
 }catch(error){await base.close();throw error;}
}

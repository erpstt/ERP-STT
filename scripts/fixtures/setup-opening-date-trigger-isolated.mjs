import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

export const openingHardTargets=[
 {table:'transaction',key:'transaction_id',date:'tran_date',trigger:'opening_lock_transaction'},
 {table:'invoice',key:'invoice_id',date:'invoice_date',trigger:'opening_lock_invoice',flag:true},
 {table:'supplier_invoice',key:'invoice_id',date:'invoice_date',trigger:'opening_lock_supplier_invoice',flag:true},
 {table:'purchase_document',key:'document_id',date:'document_date',trigger:'opening_lock_purchase_document'},
 {table:'sales_document',key:'document_id',date:'document_date',trigger:'opening_lock_sales_document'}
];
const journal={table:'journal',key:'journal_id',date:'journal_date',trigger:'opening_lock_journal',flag:true};
const allTargets=[...openingHardTargets,journal];
const source=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(text=>text.replaceAll('\r\n','\n'));
function oneLine(sql,prefix){const rows=sql.split('\n').filter(line=>line.startsWith(prefix));assert.equal(rows.length,1,'Expected one exact source statement: '+prefix);return rows[0];}
function definition(sql,name){
 const marker='create or replace function '+name+'()returns trigger',close='\nend$$;';
 const start=sql.indexOf(marker),end=sql.indexOf(close,start);
 assert.ok(start>=0&&end>start,'Current opening guard definition missing: '+name);
 assert.equal(sql.indexOf(marker,start+marker.length),-1);
 return sql.slice(start,end+close.length);
}

// Document tables are synthetic row shapes, not their full production schemas.
// The opening-run DDL, two current functions and six trigger DDL statements are
// real source. This tests date/field behavior, not posting, APIs, RLS or clients.
export async function setupOpeningDateTriggerIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const {PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  await db.exec(`create role anon;
   create table subsidiaries(subsidiary_id bigint primary key);
   create table chart_accounts(account_id bigint primary key);
   create table users(user_id bigint primary key);
   insert into subsidiaries values(1),(2),(3),(4);insert into chart_accounts values(1);insert into users values(1);`);
  for(const target of allTargets)await db.exec('create table public."'+target.table+'"('+target.key+' bigint generated always as identity primary key,'+target.date+' date,subsidiary_id bigint,note text'+(target.flag?',is_opening_balance boolean default false':'')+')');
  const initial=await source('20260911100000_opening_balances.sql');
  await db.exec(oneLine(initial,'create table if not exists opening_balance_runs('));
  await db.exec(`insert into opening_balance_runs(subsidiary_id,opening_date,load_type,transition_account_id,status)
   values(1,'2026-01-31','FISCAL_YEAR',1,'POSTED'),(2,'2026-12-31','FISCAL_YEAR',1,'DRAFT'),(3,'2026-03-31','FISCAL_YEAR',1,'POSTED');`);
  const current=await source('20261012150000_opening_fixed_asset_auxiliary.sql');
  const definitions={};
  for(const name of ['opening_date_hard_lock','prevent_before_opening_lock']){
   definitions[name]=definition(current,name);await db.exec(definitions[name]);
  }
  // Preserve the real historical revocations without claiming effective client
  // permissions: this fixture is exercised only by its owning PostgreSQL role.
  const hardFix=await source('20260911125000_fix_opening_date_hard_lock_fields.sql');
  const softFix=await source('20260911125500_fix_prevent_before_opening_lock_fields.sql');
  await db.exec(oneLine(hardFix,'revoke all on function opening_date_hard_lock() from public,anon;'));
  await db.exec(oneLine(softFix,'revoke all on function prevent_before_opening_lock() from public,anon;'));
  const hard=await source('20260911103000_opening_balance_hard_lock.sql');
  for(const target of openingHardTargets)await db.exec(oneLine(hard,'drop trigger if exists '+target.trigger+' '));
  const posting=await source('20260911101000_opening_balances_posting.sql');
  await db.exec(oneLine(posting,'drop trigger if exists opening_lock_journal '));
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const value=async(sql,args=[])=>(await rows(sql,args))[0]?.value;
  const shape=table=>{const target=allTargets.find(row=>row.table===table);assert.ok(target,'Only fixed synthetic document targets are allowed');return target;};
  async function insert(table,{date='2026-02-01',company=1,note='Synthetic date guard',opening=false}={}){
   const target=shape(table),args=[date,company,note];
   return (await rows('insert into public."'+table+'"('+target.date+',subsidiary_id,note'+(target.flag?',is_opening_balance':'')+')values($1,$2,$3'+(target.flag?',$4':'')+')returning *',target.flag?[...args,opening]:args))[0];
  }
  async function updateDate(table,id,date){const target=shape(table);return(await rows('update public."'+table+'"set '+target.date+'=$1 where '+target.key+'=$2 returning *',[date,id]))[0];}
  async function updateNote(table,id,note){const target=shape(table);return(await rows('update public."'+table+'"set note=$1 where '+target.key+'=$2 returning *',[note,id]))[0];}
  async function snapshot(){const result={};for(const table of [...allTargets.map(row=>row.table),'opening_balance_runs','subsidiaries','chart_accounts','users'])result[table]=await value('select coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)value from public."'+table+'"t');return result;}
  async function catalog(){
   const functions=await rows("select p.proname,p.prosrc,p.prosecdef,p.proconfig,p.proowner=current_user::regrole owned_by_current_role,pg_get_functiondef(p.oid)definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname=any($1)order by p.proname",[['opening_date_hard_lock','prevent_before_opening_lock']]);
   const triggers=await rows(`select t.tgname,c.relname table_name,p.proname function_name,t.tgtype::int event_mask,t.tgenabled,
    array(select a.attname::text from pg_attribute a where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr)order by a.attnum)update_columns
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid
    where not t.tgisinternal and n.nspname='public'and t.tgname=any($1)order by t.tgname`,[openingHardTargets.map(row=>row.trigger)]);
   return{functions,triggers};
  }
  return{db,boundary,rows,value,insert,updateDate,updateNote,snapshot,catalog,definitions,hardTargets:openingHardTargets,journal,
   async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

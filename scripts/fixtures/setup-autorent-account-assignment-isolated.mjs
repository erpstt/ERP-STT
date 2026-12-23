import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

const source=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(s=>s.replaceAll('\r\n','\n'));
function definition(sql,name){
 const marker='create or replace function public.'+name+'(';
 const start=sql.indexOf(marker),end=sql.indexOf('\n$$;',start);
 assert.ok(start>=0&&end>start);assert.equal(sql.indexOf(marker,start+marker.length),-1);
 return sql.slice(start,end+4);
}

// Only the real assignment trigger and configuration validator are under test.
// Company APIs, invoice accounting and production RLS are outside this fixture.
// Catalogs and links are synthetic; the unchanged runtime blocks external IO.
export async function setupAutorentAccountAssignmentIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const {PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table countries(country_id bigint primary key,country_code_iso2 text,country_code_iso3 text,name text);
   create table chart_accounts(account_id bigint primary key,category text,nature text,financial_statement text,level integer,accepts_entries boolean,is_inactive boolean);
   create table subsidiaries(subsidiary_id bigint primary key,country_id bigint not null references countries,is_active boolean not null default true);
   create table account_subsidiaries(account_id bigint references chart_accounts,subsidiary_id bigint references subsidiaries,is_active boolean not null,primary key(account_id,subsidiary_id));
   insert into countries values(1,'CO',null,'Synthetic ISO2'),(2,null,'COL','Synthetic ISO3'),(3,null,null,' cOlOmBiA '),(4,'CR','CRI','Synthetic other');
   insert into chart_accounts values
    (10,'Activo','Deudora','Balance General',4,true,false),
    (20,'Pasivo','Acreedora','Balance General',4,true,false),
    (30,'Activo','Acreedora','Balance General',4,true,false),
    (40,'Activo','Deudora','Balance General',3,true,false),
    (50,'Activo','Deudora','Balance General',4,true,true),
    (60,'Activo','Deudora','Balance General',4,false,false),
    (70,'Activo','Deudora','Estado de Resultados',4,true,false),
    (80,'Activo','Deudora','Balance General',4,true,false),
    (90,'Pasivo','Acreedora','Balance General',4,true,false);
   insert into subsidiaries values(1,1,true),(2,4,true),(3,2,true),(4,3,true);
   insert into account_subsidiaries values(80,2,true);
  `);
  const original=await source('20260929100000_colombia_income_autorent.sql');
  const invoiceStart=original.indexOf('alter table public.invoice');assert.ok(invoiceStart>0);
  await db.exec(original.slice(0,invoiceStart));
  for(const name of ['validate_income_autorent_configuration','validate_subsidiary_income_autorent'])await db.exec(definition(original,name));
  const triggerStart=original.indexOf('drop trigger if exists validate_subsidiary_income_autorent_trigger');
  const salesStart=original.indexOf('\ndo $$',triggerStart);assert.ok(triggerStart>0&&salesStart>triggerStart);
  await db.exec(original.slice(triggerStart,salesStart));
  await db.exec(await source('20260930120000_autorent_account_assignment.sql'));
  const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.value;
  const rows=async(sql,params=[])=>(await db.query(sql,params)).rows;
  async function snapshot(){
   const state={};for(const table of ['countries','chart_accounts','subsidiaries','account_subsidiaries'])state[table]=await rows('select *from '+table+' order by 1,2');return state;
  }
  async function configure({company=1,active=10,passive=20,rate='0.0110',enabled=true}={}){
   return db.query('update subsidiaries set applies_income_autorent=$2,autorent_active_account_id=$3,autorent_passive_account_id=$4,autorent_percentage=$5 where subsidiary_id=$1 returning *',[company,enabled,active,passive,rate]);
  }
  return{db,boundary,value,rows,snapshot,configure,async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

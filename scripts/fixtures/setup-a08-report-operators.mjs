// Current protected financial/export SQL on synthetic, memory-only PostgreSQL.
import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {setupPayablesAgingInvoiceType} from './setup-payables-aging-invoice-type.mjs';
import {setupEmployeeMasterSecurity} from './setup-employee-master-security.mjs';
import {loadLegacyJournalFunctions} from './load-legacy-journal-functions.mjs';
import {installAccessAdminSecurity} from './setup-access-admin-security.mjs';
import {installSessionBoundarySecurity} from './setup-session-boundary-security.mjs';
export {assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql,authId,authSession} from './isolated-role-template-security.mjs';
async function source(path){const url=new URL(path,import.meta.url),file=fileURLToPath(url),info=await lstat(file);assert.ok(info.isFile()&&!info.isSymbolicLink());assert.equal(await realpath(file),file);return(await readFile(file,'utf8')).replaceAll('\r\n','\n');}
const migration=name=>source('../../supabase/migrations/'+name);
function definition(sql,name){const escaped=name.replaceAll('.','\\.'),matches=[...sql.matchAll(new RegExp('create(?: or replace)? function '+escaped+'\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$;','gi'))];assert.equal(matches.length,1,'One reviewed function '+name);return matches[0][0];}
async function currentIdentity(db){
 await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);
 const reviewed=await source('./legacy-authorization-functions.sql'),activation=await migration('20261102014321_activate_legacy_authorization_retirement_after_server.sql');
 for(const name of ['security_assert_role_access','security_resource_allowed']){
  const marker='CREATE OR REPLACE FUNCTION public.'+name+'(',start=reviewed.indexOf(marker),end=reviewed.indexOf('$function$;',start);assert.ok(start>=0&&end>start&&reviewed.indexOf(marker,start+marker.length)===-1);
  await db.exec(reviewed.slice(start,end+'$function$;'.length));
  const patches=[...activation.matchAll(/do \$patch\$[\s\S]*?end\$patch\$;/g)].map(m=>m[0]).filter(sql=>sql.includes("oid='public."+name+"(text,text)'::regprocedure"));assert.equal(patches.length,1);await db.exec(patches[0]);
 }
 const boundary=activation.match(/delete from public\.role_access_matrix where resource_key='legacy:all';\s*alter table public\.role_access_matrix add constraint no_legacy_authorization check\(resource_key<>'legacy:all'\);/);assert.ok(boundary);await db.exec(boundary[0]);
}
async function agingDatabase(){
 const fixture=await setupPayablesAgingInvoiceType();const {db}=fixture;
 try{
  await db.exec('reset role;alter table invoice add column receivable_account_id bigint;update invoice set receivable_account_id=401');
  await db.exec('begin');await db.exec(await migration('20261202223512_aging_receivable_control_accounts.sql'));await db.exec('commit');
  return fixture;
 }catch(error){await db.close();throw error;}
}
async function bankFeeDatabase(){
 const db=new PGlite();
 try{
  for(const file of ['consolidation-security.sql','bank-transfer-security.sql','manual-journal-security.sql'])await db.exec(await source('./'+file));
  const dimensions=await source('../journal-csv-test-fixture.sql');await db.exec(dimensions.slice(dimensions.indexOf('create table customers')));
  await loadLegacyJournalFunctions(db);await db.exec('begin');await db.exec(await migration('20261031022533_secure_manual_journals.sql'));await db.exec('commit');
  await db.exec(await source('./bank-deposit-security.sql'));await db.exec(await migration('20260902090000_bank_account_transfers.sql'));await db.exec(await source('./bank-account-security.sql'));
  await db.exec('begin');await db.exec(await migration('20261031031441_secure_bank_account_writes.sql'));await db.exec('commit');
  await db.exec(await source('./bank-fee-security.sql'));
  for(const file of ['20260903180000_bank_fees_transaction.sql','20260903190000_fix_bank_fee_options.sql','20260903200000_manage_bank_fees.sql','20261027200000_bank_reconciliation_statement_fees.sql'])await db.exec(await migration(file));
  await db.exec("insert into role_access_matrix values(1,'banking:bank-fees',true,true,true,true),(2,'banking:bank-fees',false,false,true,false),(3,'banking:bank-fees',true,false,false,false),(6,'banking:bank-fees',false,false,false,true)");
  await db.exec('begin');await db.exec(await migration('20261031121106_secure_bank_fees.sql'));await db.exec('commit');
  // Retain the current private reconciliation helper, not the simplified
  // historical public test stub in bank-fee-security.sql.
  await db.exec('alter table bank_reconciliation add column fiscal_period_id bigint;create table quadratic_bank_reconciliations(bank_account_id bigint,status text,period_year integer,period_month integer)');
  const secure=await migration('20261031125441_secure_bank_reconciliation.sql');
  await db.exec('create schema reconciliation_private;revoke all on schema reconciliation_private from public,anon,authenticated,service_role;grant usage on schema reconciliation_private to authenticated');
  for(const name of ['reconciliation_private.identity','reconciliation_private.bank_scope'])await db.exec(definition(secure,name));
  let ensure=definition(await migration('20260916160000_reuse_bank_reconciliation_period.sql'),'public.ensure_open_bank_reconciliation');
  ensure=ensure.replace('public.ensure_open_bank_reconciliation(','reconciliation_private.ensure_open_bank_reconciliation(').replace('set search_path=public,pg_temp','set search_path=pg_catalog,public,pg_temp').replace(/\bbegin\b/i,'begin perform reconciliation_private.bank_scope(p_bank_account_id,p_cutoff,true);');
  await db.exec(ensure);
  assert.equal((await db.query("select md5(prosrc) d from pg_proc where oid='reconciliation_private.ensure_open_bank_reconciliation(bigint,date)'::regprocedure")).rows[0].d,'0ef6b20e15bd7577b1bfb8eae988a5de');
  await db.exec(`do $$declare body text;modified text;begin
   body:=pg_get_functiondef('bank_fee_private.register_bank_statement_fees(bigint,date,bigint[])'::regprocedure);
   modified:=replace(body,'public.ensure_open_bank_reconciliation(','reconciliation_private.ensure_open_bank_reconciliation(');
   if body=modified then raise exception 'Unexpected statement commission caller';end if;execute modified;
  end$$;drop function public.ensure_open_bank_reconciliation(bigint,date);
  revoke all on all functions in schema reconciliation_private from public,anon,authenticated,service_role;`);
  await currentIdentity(db);await db.exec("update subsidiaries set name='Synthetic bank fee company '||subsidiary_id");
  return{db};
 }catch(error){await db.close();throw error;}
}
async function entityDatabase(){
 const db=new PGlite();
 try{await setupEmployeeMasterSecurity(db);await currentIdentity(db);await db.exec("update subsidiaries set name='Synthetic export company '||subsidiary_id");return{db};}catch(error){await db.close();throw error;}
}
export async function createA08ReportDatabase(kind){
 if(kind==='aging')return agingDatabase();if(kind==='bank-fees')return bankFeeDatabase();if(kind==='entity-export')return entityDatabase();throw Error('Unknown isolated A08 family');
}

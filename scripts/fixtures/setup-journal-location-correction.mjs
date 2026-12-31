import {readFile}from'node:fs/promises';
import {setupClassicBankUnmatch}from'./setup-classic-bank-unmatch.mjs';
export{assumeSecurityUser,assumeSqlRole,deniedSql}from'./setup-classic-bank-unmatch.mjs';
export const locationCorrectionMigration='20261231170609_journal_line_location_correction.sql';
const read=async path=>(await readFile(new URL(path,import.meta.url),'utf8')).replaceAll('\r\n','\n');
export async function setupJournalLocationCorrection(){
 const fixture=await setupClassicBankUnmatch(),{db}=fixture;
 try{
  await db.exec(`create table public.locations(location_id bigint primary key,name text);
   create table public.location_subsidiaries(location_id bigint,subsidiary_id bigint);
   insert into locations values(1,'Synthetic local location');insert into location_subsidiaries values(1,1);
   alter table public.journal_line add column location_id bigint;
   alter table public.gl_impact add column gl_impact_id bigint generated always as identity primary key,add column transaction_id bigint;
   alter table public.fiscal_periods add column gl_closed boolean default false;
   create table if not exists public.bank_check(check_id bigint generated always as identity primary key,journal_id bigint,transaction_id bigint,subsidiary_id bigint,bank_account_id bigint,amount numeric,status text,location_id bigint);
   create table if not exists public.bank_check_line(check_line_id bigint generated always as identity primary key,check_id bigint,account_id bigint,amount numeric);
   create table public.solicitudes_pago(id bigint generated always as identity primary key,journal_id bigint,check_id bigint,payment_id bigint,estado text);
   create or replace function public.app_is_admin()returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from public.roles r where r.role_id=public.app_active_role_id()and lower(r.role_name)in('administrador','administrator','admin'))$$;
   update roles set role_name=case when role_id=1 then 'Administrador'else 'Contador'end;
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(1,'accounting:journals',true,false,true,false),(2,'accounting:journals',true,false,true,false),(3,'accounting:journals',true,false,false,false)on conflict(role_id,resource_key)do update set can_edit=excluded.can_edit;
   insert into locations values(2,'Synthetic foreign location');insert into location_subsidiaries values(2,2);
   -- The actual synchronization trigger is installed below. A sentinel at its
   -- downstream engine boundary makes any financial repost fail the test.
   create or replace function public.sync_journal_gl_impacts(bigint)returns void language plpgsql as $$begin raise exception 'UNEXPECTED_GL_REPOST';end$$;
  `);
  await db.query('select public.install_actor_audit($1::regclass)',['public.journal_line']);
  await db.exec(await read('./journal-location-original-guards.sql'));
  await db.exec(`create trigger pr_protect before insert or update or delete on public.journal_line for each row execute function public.pr_protect_payment();
   create trigger journal_line_gl_impact_sync after update on public.journal_line for each row execute function public.sync_journal_gl_impacts_trigger();
   revoke all on public.journal_line from public,anon,authenticated,service_role;
  `);
  await db.exec('begin');await db.exec(await read('../../supabase/migrations/'+locationCorrectionMigration));await db.exec('commit');return fixture;
 }catch(error){await db.close();throw error;}
}
export async function seedLocationCorrection(db){
 await db.exec('reset role');
 const tid=(await db.query("insert into public.\"transaction\"(tran_number,tran_date,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount)values('SYNTHETIC-LOCATION','2026-10-09',1,1,1,10,100)returning transaction_id")).rows[0].transaction_id;
 const jid=(await db.query("insert into journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,total_debit,total_credit,status)values('SYNTHETIC-LOCATION','2026-10-09',$1,1,1,10,1,100,100,'CONTABILIZADO')returning journal_id",[tid])).rows[0].journal_id;
 const lid=(await db.query('insert into journal_line(journal_id,account_id,debit,credit,note)values($1,103,100,0,\'Synthetic expense\')returning journal_line_id',[jid])).rows[0].journal_line_id;
 await db.query('insert into journal_line(journal_id,account_id,debit,credit)values($1,101,0,100)',[jid]);
 const cid=(await db.query("insert into bank_check(journal_id,transaction_id,subsidiary_id,bank_account_id,amount,status)values($1,$2,1,1,100,'APROBADA')returning check_id",[jid,tid])).rows[0].check_id;
 await db.query('insert into bank_check_line(check_id,account_id,amount)values($1,103,100)',[cid]);
 await db.query("insert into solicitudes_pago(journal_id,check_id,estado)values($1,$2,'APLICADO')",[jid,cid]);
 await db.exec('update fiscal_periods set is_closed=true,gl_closed=true where fiscal_period_id=10');
 return{journalId:jid,lineId:lid,transactionId:tid,checkId:cid};
}

import {readFile}from'node:fs/promises';
import {setupBulkClassicBankUnmatch}from'./setup-bulk-classic-bank-unmatch.mjs';
export {assumeSecurityUser,assumeSqlRole,deniedSql}from'./setup-bulk-classic-bank-unmatch.mjs';
export const groupedBankMatchMigration='20261231153746_grouped_bank_reconciliation_matches.sql';
export async function setupGroupedBankMatch(){
 const fixture=await setupBulkClassicBankUnmatch();
 try{
  await fixture.db.exec(await readFile(new URL('./grouped-bank-match-ensure-open.sql',import.meta.url),'utf8'));
  const sql=(await readFile(new URL('../../supabase/migrations/'+groupedBankMatchMigration,import.meta.url),'utf8')).replaceAll('\r\n','\n');
  await fixture.db.exec('begin');await fixture.db.exec(sql);await fixture.db.exec('commit');return fixture;
 }catch(error){await fixture.db.close();throw error;}
}
export async function seedGroupedSources(db,{book=[-132756.35],statement=[-4067.04,-128689.31]}={}){
 await db.exec('reset role');
 const books=[],lines=[];
 for(const [i,amount]of book.entries())books.push((await db.query("insert into bank_transaction(bank_account_id,tran_date,value_date,amount,tran_type,reference_number,reconciliation_status)values(1,'2026-10-30','2026-10-30',$1,'SYNTHETIC',$2,'PENDIENTE_EN_TRANSITO')returning bank_tran_id",[amount,'SYNTHETIC-GROUP-ERP-'+i])).rows[0].bank_tran_id);
 for(const [i,amount]of statement.entries())lines.push((await db.query("insert into bank_statement_line(statement_id,bank_date,amount,source_row,reference,reconciliation_status)values(1,'2026-10-30',$1,$2,$3,'PENDIENTE')returning statement_line_id",[amount,10000+i,'SYNTHETIC-GROUP-BANK-'+i])).rows[0].statement_line_id);
 return{book:books,statement:lines,bank:1,cutoff:'2026-10-31'};
}

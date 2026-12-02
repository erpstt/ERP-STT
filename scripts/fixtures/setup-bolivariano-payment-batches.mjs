import{readFile}from'node:fs/promises';import{setupPaymentBatchSecurity}from'./setup-payment-batch-security.mjs';
export const bolivarianoMigration='20261202181612_bolivariano_ec_sat_payment_format.sql';
export const approvedRequestsMigration='20261202190447_approved_payment_requests_without_invoice_due_filter.sql';
export async function setupBolivarianoPaymentBatches(db,{apply=true}={}){
 await setupPaymentBatchSecurity(db);
 await db.exec(`alter table banks add column country_id bigint default 1,add column bank_code text;
 insert into countries(country_id,name,country_code_iso2)values(99,'Ecuador','EC');
 insert into banks(bank_id,bank_name,country_id,bank_code)values(99,'Banco Bolivariano',99,'BOLI_EC'),(100,'Banco Guayaquil',99,'GYE_EC'),(101,'Banco del Austro',99,'AUSTRO_EC');
 insert into bank_account(bank_account_id,account_number,bank_id,subsidiary_id,currency_id,account_id,balance,is_credit_card,country_id)values(99,'0012345678',99,1,1,101,1000,false,99),(100,'0012345679',99,2,1,104,1000,false,99);
 alter table suppliers add column supplier_number text,add column payment_account_number text,add column payment_account_type text,add column payment_currency_id bigint,
 add column secondary_payment_bank_id bigint,add column secondary_payment_account_number text,add column secondary_payment_account_type text,add column secondary_payment_currency_id bigint;`);
 if(apply)await db.exec(await readFile(new URL('../../supabase/migrations/'+bolivarianoMigration,import.meta.url),'utf8'));
}

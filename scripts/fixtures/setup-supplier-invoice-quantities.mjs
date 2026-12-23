import assert from 'node:assert/strict';
import {setupSupplierInvoicePerformance,applySupplierInvoicePerformanceMigration} from './setup-supplier-invoice-performance.mjs';
export async function setupSupplierInvoiceQuantities(db){
 // Existing fixtures reconstruct only financial definitions in memory, then
 // install reviewed role/company/private-writer and receipt/location guards.
 await setupSupplierInvoicePerformance(db);await applySupplierInvoicePerformanceMigration(db);
 await db.exec("update subsidiaries set name='Synthetic quantity company '||subsidiary_id");
}
export async function beginQuantityCase(db,t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
export async function assumeQuantityActor(db,user=1,role=1,company=1){
 await db.exec('reset role');
 await db.query("insert into user_role_sessions values('p176-quantity',$1,$2) on conflict(session_id)do update set user_id=$1,role_id=$2",[user,role]);
 await db.query("insert into user_company_sessions values('p176-quantity',$1,$2) on conflict(session_id)do update set user_id=$1,subsidiary_id=$2",[user,company]);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-'+String(user).padStart(12,'0'),session_id:'p176-quantity'})]);await db.exec('set role authenticated');
}
export async function denyQuantitySql(db,sql,params=[],code='42501'){
 await db.exec('savepoint quantity_denied');try{await assert.rejects(db.query(sql,params),error=>error.code===code,sql);}finally{await db.exec('rollback to savepoint quantity_denied;release savepoint quantity_denied');}
}
export const quantityInvoice=()=>({invoice_number:'SYN-QUANTITY',invoice_type:'Factura Activos Fijos',supplier_id:10,payment_term_id:1,invoice_date:'2026-10-31',fiscal_period_id:10,currency_id:1,exchange_rate:1,location_id:2,memo:'Synthetic isolated quantity invoice',lines:[{account_id:201,quantity:10,unit_price:1500,amount:1,tax_rate:0,tax_amount:999,gross_amount:1,note:'Synthetic PPE quantity',es_activo_fijo:true}]});

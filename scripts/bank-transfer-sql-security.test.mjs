import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test,before,after} from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const read=name=>readFile(new URL(name,import.meta.url),'utf8');
before(async()=>{
 await db.exec(await read('./fixtures/consolidation-security.sql'));
 await db.exec(await read('./fixtures/bank-transfer-security.sql'));
 await db.exec(await read('../supabase/migrations/20260902090000_bank_account_transfers.sql'));
 await db.exec('begin');
 await db.exec(await read('../supabase/migrations/20261031015835_secure_bank_transfers.sql'));
 await db.exec('commit');
 await db.exec(await read('./fixtures/bank-transfer-lifecycle.sql'));
 await db.exec(await read('../supabase/migrations/20260903130000_fix_transfer_gl_balance.sql'));
 await db.exec(await read('../supabase/migrations/20261229164134_bank_transfer_view_edit_void.sql'));
 await db.exec(await read('./fixtures/bank-transfer-legacy-availability.sql'));
 await db.exec(await read('../supabase/migrations/20261229172624_enable_bank_transfer_action_permissions.sql'));
});
after(async()=>db.close());
async function transaction(t){await db.exec('reset role;begin');t.after(async()=>db.exec('rollback;reset role'));}
async function assume(user=1,role=1,sid=1){
 await db.exec('reset role');
 await db.query(`insert into user_role_sessions values('fixture',$1,$2) on conflict(session_id) do update set user_id=$1,role_id=$2`,[user,role]);
 await db.query(`insert into user_company_sessions values('fixture',$1,$2) on conflict(session_id) do update set user_id=$1,subsidiary_id=$2`,[user,sid]);
 await db.query(`select set_config('request.jwt.claims',$1,false)`,[JSON.stringify({sub:`00000000-0000-0000-0000-${String(user).padStart(12,'0')}`,session_id:'fixture',role:'authenticated'})]);
 await db.exec('set role authenticated');
}
async function denied(sql,code='42501',params=[]){
 await db.exec('savepoint expected_denial');
 try{await assert.rejects(db.query(sql,params),e=>e.code===code);}
 finally{await db.exec('rollback to savepoint expected_denial;release savepoint expected_denial');}
}
const payload={transferDate:'2026-10-10',sourceAccountId:1,destinationAccountId:2,sourceAmount:100,destinationAmount:100};
const create=async(p=payload)=>(await db.query('select create_bank_transfer($1) data',[p])).rows[0].data;
const rpcs=['bank_transfer_options()',"create_bank_transfer('{}')","run_bank_transfer_report('{}')",'bank_transfer_journal(0)','bank_transfer_detail(0)',"update_bank_transfer(0,'{}',null)","void_bank_transfer(0,null,'test')"];

test('opciones y acciones por fila habilitan edición y anulación con permisos reales, conservando consulta y cierres',async t=>{
 await transaction(t);await assume();const r=await create();
 const state=async()=>{
  const o=(await db.query('select bank_transfer_options() d')).rows[0].d;
  const report=(await db.query('select run_bank_transfer_report($1) d',[{dateFrom:'2026-10-01',dateTo:'2026-10-31'}])).rows[0].d;
  const a=report.rows.find(row=>row.transfer_id===r.transferId)._actions;
  return{edit:o.access.canEdit&&a.canEdit,void:o.access.canDelete&&a.canVoid};
 };
 assert.deepEqual(await state(),{edit:true,void:true});
 await assume(1,3);assert.deepEqual(await state(),{edit:false,void:false});
 await db.exec('reset role;update fiscal_periods set gl_closed=true where fiscal_period_id=10');await assume();
 assert.deepEqual(await state(),{edit:false,void:false});
});

test('anon y service_role no ejecutan RPC; calculos privados no son API para usuarios',async t=>{
 await transaction(t);
 for(const role of ['anon','service_role']){await db.exec(`reset role;set role ${role}`);for(const rpc of rpcs)await denied(`select public.${rpc}`);}
 await assume();await denied('select bank_transfer_private.create_bank_transfer(\'{}\')');
});

test('los cuatro RPC comprueban rol activo, membresia y usuario activo antes de operar',async t=>{
 await transaction(t);
 for(const identity of [[2,4,1],[1,5,1],[3,1,2]]){await assume(...identity);for(const rpc of rpcs)await denied(`select public.${rpc}`);}
 await assume(1,3);await denied('select create_bank_transfer($1)','42501',[payload]);
 await db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');await assume();
 await denied('select bank_transfer_options()');
 await db.exec('reset role;update users set is_active=false where user_id=4');await assume(4,5);
 await denied('select bank_transfer_options()');
});

test('transferencia legitima conserva saldos, asiento y movimientos; lectura no permite crear',async t=>{
 await transaction(t);await assume();
 const options=(await db.query('select bank_transfer_options() data')).rows[0].data;
 assert.equal(options.subsidiaryId,1);assert.ok(options.accounts.every(a=>a.id!==3));
 const result=await create();assert.ok(result.transferId);assert.ok(result.journalId);
 await db.exec('reset role');
 assert.deepEqual((await db.query('select bank_account_id,balance::float8 balance from bank_account where bank_account_id in(1,2) order by bank_account_id')).rows,
 [{bank_account_id:1,balance:900},{bank_account_id:2,balance:1100}]);
 const journal=(await db.query('select total_debit::float8 debit,total_credit::float8 credit from journal')).rows[0];
 assert.deepEqual(journal,{debit:100,credit:100});assert.equal((await db.query('select * from bank_transaction')).rows.length,2);
 await assume(1,3);
 const detail=(await db.query('select bank_transfer_journal($1) data',[result.transferId])).rows[0].data;
 assert.equal(detail.lines.length,2);
 const report=(await db.query('select run_bank_transfer_report($1) data',[{dateFrom:'2026-10-01',dateTo:'2026-10-31'}])).rows[0].data;
 assert.equal(report.rows.length,1);assert.equal(report.summary.totalTransferred,100);
 await denied('select create_bank_transfer($1)','42501',[payload]);
});

test('cuentas bancarias y contables ajenas, comisiones ajenas e importes no finitos son rechazados sin escribir',async t=>{
 await transaction(t);await assume();
 for(const invalid of [{...payload,destinationAccountId:3},{...payload,destinationAccountId:4},
 {...payload,commissionAmount:1,commissionAccountId:104},{...payload,commissionAmount:1,commissionAccountId:101}])await denied('select create_bank_transfer($1)','42501',[invalid]);
 for(const invalid of [{...payload,sourceAmount:null},{...payload,destinationAmount:'NaN'},
 {...payload,sourceAmount:'Infinity'},{...payload,commissionAmount:'-Infinity'},{...payload,destinationAccountId:1}])
 await denied('select create_bank_transfer($1)','22023',[invalid]);
 await db.exec('reset role');assert.equal((await db.query('select * from bank_transfer')).rows.length,0);
 assert.equal((await db.query('select * from journal')).rows.length,0);
 assert.equal((await db.query('select balance::float8 balance from bank_account where bank_account_id=1')).rows[0].balance,1000);
});

test('comision valida se contabiliza con saldo y asiento equilibrados',async t=>{
 await transaction(t);await assume();await create({...payload,commissionAmount:5,commissionAccountId:103});
 await db.exec('reset role');
 const j=(await db.query('select total_debit::float8 debit,total_credit::float8 credit from journal')).rows[0];assert.deepEqual(j,{debit:105,credit:105});
 const lines=(await db.query('select sum(debit_fx)::float8 debit,sum(credit_fx)::float8 credit from journal_line')).rows[0];assert.deepEqual(lines,{debit:105,credit:105});
 assert.equal((await db.query('select balance::float8 balance from bank_account where bank_account_id=1')).rows[0].balance,895);
});

test('RLS y consulta de asiento niegan subsidiarias ajenas y bloquean escritura directa',async t=>{
 await transaction(t);await assume();const own=await create();
 await db.exec('reset role');await db.query('insert into bank_transfer(transfer_number,from_account_id,to_account_id,amount,transfer_date,subsidiary_id,accreditation_date,source_amount,destination_amount,applied_exchange_rate,source_base_rate,destination_base_rate,source_base_amount,destination_base_amount,journal_id) values(\'FOREIGN\',3,3,1,\'2026-10-10\',2,\'2026-10-10\',1,1,1,1,1,1,1,$1)',[own.journalId]);
 await assume(1,3);assert.equal((await db.query('select * from bank_transfer')).rows.length,1);
 const foreign=(await db.query('select transfer_id from bank_transfer where transfer_number=\'FOREIGN\'')).rows;assert.equal(foreign.length,0);
 await denied('select bank_transfer_journal(999999)');
 for(const sql of ['insert into bank_transfer default values','update bank_transfer set amount=1','delete from bank_transfer','truncate bank_transfer'])await denied(sql);
 await assume(2,4);assert.equal((await db.query('select * from bank_transfer')).rows.length,0);
});

test('punteros inconsistentes no exponen datos de cuentas o asientos de otra subsidiaria',async t=>{
 await transaction(t);await assume();const own=await create();
 await db.exec('reset role');await db.query('update bank_transfer set to_account_id=3 where transfer_id=$1',[own.transferId]);
 await assume();await denied(`select bank_transfer_journal(${own.transferId})`);
 const report=(await db.query('select run_bank_transfer_report($1) data',[{dateFrom:'2026-10-01',dateTo:'2026-10-31'}])).rows[0].data;assert.equal(report.rows.length,0);
 await db.exec('reset role');await db.query('update bank_transfer set to_account_id=2 where transfer_id=$1',[own.transferId]);
 await db.query('update journal set subsidiary_id=2 where journal_id=$1',[own.journalId]);
 await assume();await denied(`select bank_transfer_journal(${own.transferId})`);
});

const detail=async id=>(await db.query('select bank_transfer_detail($1) d',[id])).rows[0].d;
const update=async(id,p,revision)=>(await db.query('select update_bank_transfer($1,$2,$3) d',[id,p,revision])).rows[0].d;
const balances=async()=>{await db.exec('reset role');return(await db.query('select balance::float8 b from bank_account where bank_account_id in(1,2) order by bank_account_id')).rows.map(r=>r.b);};
test('editar conserva ID, número y origen contable, actualiza saldos y rechaza una revisión anterior',async t=>{
 await transaction(t);await assume();const r=await create(),d=await detail(r.transferId);
 const changed=await update(r.transferId,{...payload,sourceAmount:200,destinationAmount:200,concept:'Edited synthetic'},d.revision);
 assert.equal(changed.transferId,r.transferId);assert.equal(changed.transactionNumber,r.transactionNumber);assert.equal(changed.journalId,r.journalId);
 assert.deepEqual(await balances(),[800,1200]);await assume();
 await denied('select update_bank_transfer($1,$2,$3)','55000',[r.transferId,payload,d.revision]);
 await db.exec('reset role');assert.equal((await db.query('select count(*) n from bank_transfer')).rows[0].n,1);
 assert.equal((await db.query('select count(*) n from bank_transaction')).rows[0].n,2);
 assert.equal((await db.query('select sum(debit_amount-credit_amount)::float8 b from gl_impact')).rows[0].b,0);
});
test('anulación conserva original y crea una sola reversión de movimientos y GL, incluida comisión',async t=>{
 await transaction(t);await assume();const r=await create({...payload,commissionAmount:5,commissionAccountId:103}),d=await detail(r.transferId);
 const result=(await db.query('select void_bank_transfer($1,$2,$3) d',[r.transferId,d.revision,'Synthetic reason'])).rows[0].d;
 assert.equal(result.status,'ANULADA');assert.deepEqual(await balances(),[1000,1000]);
 assert.equal((await db.query('select count(*) n from bank_transaction')).rows[0].n,4);
 assert.equal((await db.query('select count(*) n from journal')).rows[0].n,2);
 assert.equal(Number((await db.query('select sum(debit_amount-credit_amount) b from gl_impact')).rows[0].b),0);
 assert.equal((await db.query('select count(*) n from gl_impact where transaction_id is not null')).rows[0].n,6,'Each of three original legs has exactly one reversal');
 assert.equal(Number((await db.query('select sum(amount) b from bank_transaction')).rows[0].b),0);
 await assume();const current=await detail(r.transferId);assert.equal(current.header.status,'ANULADA');assert.equal(current._actions.canEdit,false);
 await denied('select void_bank_transfer($1,$2,$3)','55000',[r.transferId,current.revision,'Again']);
 const report=(await db.query('select run_bank_transfer_report($1) d',[{dateFrom:'2026-10-01',dateTo:'2026-10-31'}])).rows[0].d;
 assert.equal(report.rows[0].status,'ANULADA');assert.equal(report.summary.totalTransferred,0);
});
test('conciliaciones, punteos, período cerrado y saldo gastado bloquean editar y anular sin cambios',async t=>{
 await transaction(t);await assume();const r=await create(),d=await detail(r.transferId);
 for(const sql of ["update fiscal_periods set gl_closed=true", "update bank_transaction set reconciliation_status='CONCILIADO'", "insert into bank_reconciliation values(1,'2026-10-31','CERRADA')", "insert into quadratic_bank_reconciliations values(2,2026,10,'approved')", "insert into bank_reconciliation_match select bank_tran_id from bank_transaction limit 1"]){
  await db.exec('reset role;savepoint blocked;'+sql);await assume();
  await denied('select update_bank_transfer($1,$2,$3)','55000',[r.transferId,payload,d.revision]);await denied('select void_bank_transfer($1,$2,$3)','55000',[r.transferId,d.revision,'Blocked']);
  await db.exec('reset role;rollback to savepoint blocked;release savepoint blocked');
 }
 await db.exec('update bank_account set balance=50 where bank_account_id=2');await assume();
 await denied('select void_bank_transfer($1,$2,$3)','55000',[r.transferId,d.revision,'Spent']);
 await denied('select update_bank_transfer($1,$2,$3)','55000',[r.transferId,{...payload,sourceAmount:25,destinationAmount:25},d.revision]);
 await denied('select update_bank_transfer($1,$2,$3)','42501',[r.transferId,{...payload,destinationAccountId:4},d.revision]);
});
test('detalle y acciones exigen alcance, permiso y revisión; lectura no permite modificar',async t=>{
 await transaction(t);await assume();const r=await create(),d=await detail(r.transferId);await assume(1,3);
 const reader=await detail(r.transferId);assert.equal(reader._actions.canEdit,false);assert.equal(reader._actions.canVoid,false);
 await denied('select update_bank_transfer($1,$2,$3)','42501',[r.transferId,payload,d.revision]);await denied('select void_bank_transfer($1,$2,$3)','42501',[r.transferId,d.revision,'Denied']);
 await assume(1,1,2);await denied('select bank_transfer_detail($1)','42501',[r.transferId]);
 await assume();await denied('select update_bank_transfer($1,$2,null)','55000',[r.transferId,payload]);
});

test('edición conserva tasas históricas y la reversión compensa moneda original en cada libro',async t=>{
 await transaction(t);await db.exec("update bank_account set currency_id=2 where bank_account_id=2;insert into exchange_rates values(2,1,'2026-10-01',0.002)");await assume();
 const p={...payload,sourceAmount:1,destinationAmount:500};const r=await create(p);let d=await detail(r.transferId);
 await db.exec('reset role;delete from exchange_rates');await assume();await update(r.transferId,{...p,concept:'Keep historical rate'},d.revision);d=await detail(r.transferId);
 assert.equal(Number(d.header.destination_base_rate),0.002);await db.exec('reset role');
 await db.query('insert into gl_impact select subsidiary_id,account_id,posting_date,debit_amount,credit_amount,transaction_id,fiscal_period_id,2,debit_fx,credit_fx,2 from gl_impact where transaction_id=$1',[d.header.transaction_id]);
 await assume();assert.equal((await detail(r.transferId))._actions.canEdit,false);await denied('select update_bank_transfer($1,$2,$3)','55000',[r.transferId,p,d.revision]);await db.query('select void_bank_transfer($1,$2,$3)',[r.transferId,d.revision,'Synthetic FX reversal']);await db.exec('reset role');
 const groups=(await db.query('select accounting_book_id,account_id,sum(debit_amount-credit_amount)::float8 base,sum(debit_fx-credit_fx)::float8 native from gl_impact where transaction_id is not null group by 1,2')).rows;
 assert.equal(groups.length,4);assert.ok(groups.every(g=>g.base===0&&g.native===0));
});

test('fallo de tasas o período destino cerrado revierte toda la edición, incluso saldos y movimientos',async t=>{
 await transaction(t);await db.exec("update bank_account set currency_id=2 where bank_account_id=2;insert into exchange_rates values(2,1,'2026-10-01',0.002)");await assume();
 const p={...payload,sourceAmount:1,destinationAmount:500};const r=await create(p),d=await detail(r.transferId);
 await db.exec('reset role;delete from exchange_rates');await assume();
 await denied('select update_bank_transfer($1,$2,$3)','22023',[r.transferId,{...p,transferDate:'2026-10-11',accreditationDate:'2026-10-11'},d.revision]);
 assert.equal((await detail(r.transferId)).revision,d.revision);assert.deepEqual(await balances(),[999,1500]);
 await db.exec("insert into fiscal_periods(fiscal_period_id,subsidiary_id,start_date,end_date,is_closed,gl_closed) values(11,1,'2026-11-01','2026-11-30',false,true)");await assume();
 await denied('select update_bank_transfer($1,$2,$3)','55000',[r.transferId,{...p,transferDate:'2026-11-10',accreditationDate:'2026-11-10'},d.revision]);
});

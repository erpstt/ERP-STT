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
 await db.exec(`create table locations(location_id bigint primary key,name text);create table location_subsidiaries(location_id bigint,subsidiary_id bigint);
 insert into locations values(1,'Synthetic local'),(2,'Synthetic foreign');insert into location_subsidiaries values(1,1),(2,2);
 alter table journal add column location_id bigint;alter table journal_line add column location_id bigint;`);
 const migration=await read('../supabase/migrations/20261231172855_bank_transfer_location_required.sql');
 await db.exec('begin');await db.exec(migration.slice(0,migration.indexOf('-- Extend administrative correction')));await db.exec('commit');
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

test('one mapped location defaults to every new bank and FX/commission line without changing money',async t=>{
 await transaction(t);
 await db.exec(`insert into chart_accounts(account_id,account_number,account_name,category)values(105,'105','Synthetic foreign bank','Activo'),(106,'632001','Pérdida cambiaria','Gasto');
 insert into account_subsidiaries values(105,1,true),(106,1,true);
 insert into bank_account values(5,'SYNTHETIC-FX',1,1,2,105,1000,false);
 insert into exchange_rates values(2,1,'2026-10-01',1.2);`);
 await assume();const r=await create({...payload,destinationAccountId:5,destinationAmount:80,commissionAmount:2,commissionAccountId:103});
 const detail=(await db.query('select bank_transfer_detail($1)r',[r.transferId])).rows[0].r;
 assert.equal(detail.header.location_id,1);await db.exec('reset role');
 const rows=(await db.query('select location_id,account_id,debit,credit from journal_line where journal_id=$1 order by account_id',[r.journalId])).rows;
 assert.equal(rows.length,4);assert.ok(rows.every(l=>l.location_id===1));
 assert.deepEqual(rows.map(l=>[l.account_id,Number(l.debit),Number(l.credit)]),[[101,0,102],[103,2,0],[105,96,0],[106,4,0]]);
 assert.deepEqual((await db.query('select balance from bank_account where bank_account_id in(1,5)order by bank_account_id')).rows.map(x=>Number(x.balance)),[898,1080]);
});

test('multiple or absent locations fail atomically, and a foreign company location is refused',async t=>{
 await transaction(t);await db.exec("insert into locations values(3,'Another local');insert into location_subsidiaries values(3,1)");await assume();
 await denied('select create_bank_transfer($1)','22023',[payload]);await denied('select create_bank_transfer($1)','42501',[{...payload,locationId:2}]);
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from bank_transfer')).rows[0].n,0);assert.equal(Number((await db.query('select balance from bank_account where bank_account_id=1')).rows[0].balance),1000);
 await db.exec('delete from location_subsidiaries where subsidiary_id=1');await assume();await denied('select create_bank_transfer($1)','22023',[payload]);
});

test('edit and reversal preserve the chosen location; options only return mapped locations',async t=>{
 await transaction(t);await db.exec("insert into locations values(3,'Another local');insert into location_subsidiaries values(3,1)");await assume();
 const opts=(await db.query('select bank_transfer_options()r')).rows[0].r;assert.deepEqual(opts.locations.map(x=>x.id).sort(),[1,3]);
 const r=await create({...payload,locationId:3});let h=(await db.query('select bank_transfer_detail($1)r',[r.transferId])).rows[0].r;assert.equal(h.header.location_id,3);
 await db.query('select update_bank_transfer($1,$2,$3)',[r.transferId,{...payload,locationId:1},h.revision]);
 h=(await db.query('select bank_transfer_detail($1)r',[r.transferId])).rows[0].r;assert.equal(h.header.location_id,1);
 const v=(await db.query('select void_bank_transfer($1,$2,$3)r',[r.transferId,h.revision,'Synthetic reversal preserves location'])).rows[0].r;
 await db.exec('reset role');const lines=(await db.query('select location_id from journal_line where journal_id=$1',[v.reversalJournalId])).rows;assert.equal(lines.length,2);assert.ok(lines.every(l=>l.location_id===1));
});

test('source insert guard fills a missing line location and refuses incompatible or foreign location',async t=>{
 await transaction(t);await assume();const r=await create();await db.exec('reset role');
 await db.query('insert into journal_line(journal_id,account_id,debit,credit)values($1,103,0,0)',[r.journalId]);
 assert.ok((await db.query('select location_id from journal_line where journal_id=$1',[r.journalId])).rows.every(l=>l.location_id===1));
 await denied('insert into journal_line(journal_id,account_id,debit,credit,location_id)values($1,103,0,0,2)','42501',[r.journalId]);
 await db.exec("insert into locations values(3,'Other local');insert into location_subsidiaries values(3,1)");
 await denied('insert into journal_line(journal_id,account_id,debit,credit,location_id)values($1,103,0,0,3)','22023',[r.journalId]);
});


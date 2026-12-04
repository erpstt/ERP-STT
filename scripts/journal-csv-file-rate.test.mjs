import assert from'node:assert/strict';
import{before,after,test}from'node:test';
import{PGlite}from'@electric-sql/pglite';
import{createHash}from'node:crypto';
import{setupJournalCsvAutomaticRate,applyDepositCsvAutomaticRate,applyJournalCsvAutomaticRate}from'./fixtures/setup-journal-csv-automatic-rate.mjs';
import{assertIsolatedTestArgs}from'./lib/migration-preview.mjs';
assertIsolatedTestArgs();
const db=new PGlite(),q=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.d;
const base={asiento_referencia:'AUTO-JOURNAL',tipo_asiento:'ASI_DIA',fecha:'2026-10-10',moneda:'USD',nota_asiento:'Synthetic automatic quote',numero_cuenta:'103',debito:'100.123456',credito:'0',nota_linea:'Synthetic debit',mes_servicio:''};
const rows=(patch={})=>[{...base,...patch},{...base,...patch,numero_cuenta:'101',debito:'0',credito:'100.123456',nota_linea:'Synthetic credit'}];
const foreign=(patch={})=>rows({moneda:'CRC',...patch});
async function assume(role=1,sid=1){await db.exec('reset role');await db.query("insert into user_role_sessions values('fixture',1,$1)on conflict(session_id)do update set user_id=1,role_id=$1",[role]);await db.query("insert into user_company_sessions values('fixture',1,$1)on conflict(session_id)do update set user_id=1,subsidiary_id=$1",[sid]);await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-000000000001',session_id:'fixture',role:'authenticated'})]);await db.exec('set role authenticated');}
const preview=data=>q('select journal_csv_preview($1,1)d',[data]);
const confirm=(data,p)=>q('select journal_csv_import($1,1,$2,$3,$4)d',[data,p.context,p.fingerprint,p.validationDigest]);
async function rejected(fn,code){await db.exec('savepoint expected_error');try{await assert.rejects(fn,e=>e.code===code);}finally{await db.exec('rollback to expected_error;release expected_error');}}
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));await assume();}
async function snapshot(){await db.exec('reset role');const result=await q("select jsonb_build_object('journals',(select count(*)from journal),'lines',(select count(*)from journal_line),'gl',(select count(*)from gl_impact),'transactions',(select count(*)from public.\"transaction\"),'receipts',(select count(*)from journal_csv_imports),'v2',(select count(*)from journal_csv_private.imports),'refs',(select count(*)from journal_csv_private.documents),'bank',(select jsonb_agg(jsonb_build_array(bank_account_id,balance)order by bank_account_id)from bank_account),'sequences',(select jsonb_object_agg(sequencename,last_value)from pg_sequences where schemaname='public'))d");await db.exec('set role authenticated');return result;}
let beforeMetadata;
const metadata=async()=>(await db.query("select oid,oid::regprocedure::text signature,md5(prosrc)md5,proowner,proacl::text acl,proconfig,prosecdef,provolatile from pg_proc where oid=any($1::oid[])order by oid",[beforeMetadata?.map(x=>x.oid)??(await db.query("select oid from pg_proc where pronamespace not in('pg_catalog'::regnamespace,'information_schema'::regnamespace)and pronamespace::regnamespace::text not like'pg_%'")).rows.map(x=>x.oid)])).rows;
before(async()=>{
 await setupJournalCsvAutomaticRate(db);await assume();
 const legacy=rows({asiento_referencia:'HISTORICAL-REFERENCE',tipo_cambio:'1'});
 assert.equal((await q('select import_journal_csv($1,false,1)d',[legacy])).created,1);
 await db.exec('reset role');await applyDepositCsvAutomaticRate(db);beforeMetadata=await metadata();await applyJournalCsvAutomaticRate(db);await db.exec(await (await import('node:fs/promises')).readFile(new URL('./journal-csv-file-rate.sql',import.meta.url),'utf8'));
});
after(()=>db.close());

test('CSV rate is preserved, posted, fingerprinted and validated atomically',async t=>{
 await tx(t);const data=foreign({tipo_cambio:'151'}),p=await preview(data);assert.equal(p.valid,true,JSON.stringify(p.errors));assert.equal(Number(p.entries[0].exchangeRate),151);assert.equal(p.entries[0].rateSource,'CSV');
 const changed=await preview(foreign({tipo_cambio:'152'}));assert.notEqual(changed.fingerprint,p.fingerprint);assert.notEqual(changed.validationDigest,p.validationDigest);
 const result=await confirm(data,p);assert.equal(result.created,1);await db.exec('reset role');const h=(await db.query('select * from journal where journal_id=$1',[result.entries[0].journalId])).rows[0];assert.equal(Number(h.exchange_rate),151);const g=(await db.query('select sum(debit_amount)::numeric d,sum(credit_amount)::numeric c from gl_impact where transaction_id=$1',[h.transaction_id])).rows[0];assert.equal(Number(g.d),Number(g.c));assert.equal(Number(g.d),15118.641856);
});
test('invalid, mixed and local non-unit rates are rejected',async t=>{
 await tx(t);for(const value of ['0','-1','NaN','abc','1,51']){const p=await preview(foreign({tipo_cambio:value}));assert.equal(p.valid,false,value);}
 for(const value of ['', '152']){const data=foreign({tipo_cambio:'151'});data[1].tipo_cambio=value;assert.equal((await preview(data)).valid,false);}
 assert.equal((await preview(rows({tipo_cambio:'151'}))).valid,false);
 assert.equal((await preview(foreign())).valid,true);
});

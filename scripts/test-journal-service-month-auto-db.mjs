import assert from 'node:assert/strict';
import{test,before,after}from'node:test';
import{assertIsolatedTestArgs}from'./lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated journal service month tests accept no arguments.\n');process.exit(2);}
const{setupJournalServiceMonthAutoIsolated,journalServiceMonthBackfillTargetContract}=await import('./fixtures/setup-journal-service-month-auto-isolated.mjs');
let f,backfill;
before(async()=>{backfill=await journalServiceMonthBackfillTargetContract();f=await setupJournalServiceMonthAutoIsolated();});
after(async()=>{if(f)await f.close();});
async function transaction(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback');await f.owner();});}
async function rejected(run,expected='42501',actor=[1,1,1,1]){
 const before=await f.snapshot();await f.assume(...actor);await f.db.exec('savepoint expected_failure');
 try{await assert.rejects(run,error=>typeof expected==='string'?error.code===expected:expected.test(error.message));}
 finally{await f.db.exec('rollback to expected_failure;release expected_failure');}
 assert.deepEqual(await f.snapshot(),before,'Refusal preserves journal, financial rows, receipts and transactional counters');
}
const months=stored=>stored.lines.map(line=>line.service_month);
const countries=stored=>stored.lines.map(line=>line.service_country_id);
function balanced(stored){assert.ok(stored.gl.count>=2);assert.equal(Number(stored.gl.debit),10);assert.equal(Number(stored.gl.credit),10);assert.equal(stored.header.journal_number,stored.header.tran_number);}

test('historical UPDATE target contract alone selects original automatic rows and is idempotent with an active sentinel',()=>{
 assert.equal(backfill.status,'PASS');assert.equal(backfill.sentinelAlwaysEnabled,true);assert.deepEqual(backfill.targetIds,[1,2,3,6]);assert.deepEqual(backfill.preservedIds,[4,5,7,8,9]);assert.match(backfill.scope,/no historical DDL/);
});

test('current native authorization, real numbering, automatic helper types and existing GL trigger are retained',async t=>{
 await transaction(t);assert.deepEqual(await f.glCatalog(),f.glBefore);assert.ok(f.schemaEvidence.functionsInspected>0);assert.match(f.schemaEvidence.scope,/not a complete production schema/);
 t.diagnostic('JOURNAL_ENGINE_EVIDENCE '+JSON.stringify({callsite:f.callsiteEvidence,schema:f.schemaEvidence,protectedFunctionsBefore:f.protectedBefore,protectedFunctionsAfter:f.protectedAfter}));
 assert.equal(await f.value("select position('legacy:all'in prosrc)=0 value from pg_proc where oid='public.security_assert_role_access(text,text)'::regprocedure"),true);
 const body=await f.value("select prosrc value from pg_proc where oid='public.automatic_journal_service_month(bigint)'::regprocedure");for(const type of f.automaticTypes)assert.match(body,new RegExp(type));
 assert.doesNotMatch(await f.value("select prosrc value from pg_proc where oid='sequence_security_private.runtime_manual_journal_next(text,bigint)'::regprocedure"),/synthetic_transfer_number/);
 assert.equal(await f.value("select count(*)::int value from pg_trigger where not tgisinternal and tgname in('enforce_automatic_journal_service_month_trigger','refresh_automatic_journal_service_month_trigger')and tgenabled='O'"),2);
 for(const signature of ['public.next_manual_journal_number(text,bigint)','sequence_security_private.runtime_manual_journal_next(text,bigint)','public.automatic_journal_service_month(bigint)'])assert.equal(await f.value("select has_function_privilege('authenticated',$1,'execute')value",[signature]),false,signature);
 assert.equal(await f.value("select has_table_privilege('authenticated','public.journal_line','update')value"),false);
});

for(const kind of ['ASI_DIA','ASI_NOM','ASI_LIQ','ASI_UTI','ASI_COS'])test(kind+' actual create and edit derive every line month, retain matching numbers and post balanced GL',async t=>{
 await transaction(t);await f.assume();const id=await f.create(f.payload(kind));let stored=await f.stored(id);
 assert.deepEqual(months(stored),Array(3).fill('2026-10'));assert.equal(stored.header.transaction_abbreviation,kind);assert.match(stored.header.journal_number,new RegExp('^'+kind+'-'));balanced(stored);
 const original=stored.header.journal_number;await f.assume();await f.update(id,f.payload(kind,'2026-11',['1988-01','1988-02','1988-03']));stored=await f.stored(id);
 assert.deepEqual(months(stored),Array(3).fill('2026-11'));assert.equal(stored.header.journal_number,original);assert.equal(stored.header.service_month,'2026-11');balanced(stored);
 assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

test('pending create and date edit preserve each explicit month and service country',async t=>{
 await transaction(t);const a=['2024-01','2024-02','2024-03'],b=['2025-04','2025-05','2025-06'];await f.assume();const id=await f.create(f.payload('ASI_PEN','2026-10',a));
 let stored=await f.stored(id);assert.deepEqual(months(stored),a);assert.deepEqual(countries(stored),[1,1,1]);balanced(stored);
 await f.assume();await f.update(id,f.payload('ASI_PEN','2026-11',b));stored=await f.stored(id);assert.deepEqual(months(stored),b);assert.deepEqual(countries(stored),[1,1,1]);balanced(stored);
});

test('changing an automatic entry to pending preserves its historical number and explicit dimensions',async t=>{
 await transaction(t);await f.assume();const id=await f.create(f.payload());const before=await f.stored(id),explicit=['2022-01','2022-02','2022-03'];
 await f.assume();await f.update(id,f.payload('ASI_PEN','2026-11',explicit));const after=await f.stored(id);
 assert.equal(after.header.journal_number,before.header.journal_number);assert.match(after.header.journal_number,/^ASI_DIA-/);assert.equal(after.header.journal_type,f.payload('ASI_PEN').journal_type);assert.equal(after.header.transaction_abbreviation,before.header.transaction_abbreviation);assert.deepEqual(months(after),explicit);assert.deepEqual(countries(after),[1,1,1]);balanced(after);
});

test('actual line and header triggers prevent forcing another automatic month through owner maintenance',async t=>{
 await transaction(t);await f.assume();const id=await f.create(f.payload());await f.owner();
 await f.db.query("update journal_line set service_month='1900-01'where journal_id=$1",[id]);assert.deepEqual(months(await f.stored(id)),Array(3).fill('2026-10'));
 await f.db.query("update journal set journal_date='2026-11-15',fiscal_period_id=810 where journal_id=$1",[id]);assert.deepEqual(months(await f.stored(id)),Array(3).fill('2026-11'));balanced(await f.stored(id));
 // Owner-only maintenance is not an authenticated raw-write or client API claim.
});

test('an APERTURA journal linked by the real transaction trigger to ASI_DIA keeps its own explicit months',async t=>{
 await transaction(t);await f.owner();const id=await f.value("insert into journal(journal_number,journal_date,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,memo,journal_type,total_debit,total_credit,status)values('SYN-OPEN-SERVICE-MONTH','2026-10-15',1,1,10,1,'Synthetic outside scope','APERTURA',10,10,'CONTABILIZADO')returning journal_id value");
 await f.db.query("insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,gross_amount,note,service_month)values($1,8601,10,0,10,0,10,'Synthetic opening','2020-01'),($1,403,0,10,0,10,10,'Synthetic opening','2020-02')",[id]);
 const stored=await f.stored(id);assert.equal(stored.header.transaction_abbreviation,'ASI_DIA');assert.equal(await f.value('select automatic_journal_service_month($1)value',[id]),null);assert.deepEqual(months(stored),['2020-01','2020-02']);balanced(stored);
});

test('invalid pending months and countries refuse current edits atomically',async t=>{
 await transaction(t);const explicit=['2024-01','2024-02','2024-03'];await f.assume();const id=await f.create(f.payload('ASI_PEN','2026-10',explicit));
 const invalidMonth=f.payload('ASI_PEN','2026-11',['2026-13','2024-02','2024-03']);await rejected(()=>f.update(id,invalidMonth),/Mes de servicio inválido|AAAA-MM/);
 for(const country of ['',999999]){const p=f.payload('ASI_PEN','2026-11',explicit);p.lines[0].service_country_id=country;await rejected(()=>f.update(id,p),/País de servicio válido/);}
 assert.deepEqual(months(await f.stored(id)),explicit);
});

test('current pending invoice and cost account restrictions cannot be bypassed by valid service dimensions',async t=>{
 await transaction(t);
 const pending=f.payload('ASI_PEN');pending.lines[0].account_id=103;await rejected(()=>f.create(pending),'22023');
 const cost=f.payload('ASI_COS');cost.lines[0].account_id=8601;await rejected(()=>f.create(cost),'22023');
});

test('native device, active read-only role, foreign-company update and missing membership reject without financial changes',async t=>{
 await transaction(t);await f.assume();const id=await f.create(f.payload());
 await rejected(()=>f.create(f.payload()),'42501',[1,1,1,2]);
 await rejected(()=>f.create(f.payload()),'42501',[1,3,1,1]);
 await rejected(()=>f.update(id,f.payload()),'42501',[1,1,2,1]);
 await f.owner();await f.db.exec('savepoint revoked_company;delete from user_subsidiaries where user_id=1 and subsidiary_id=1');
 await rejected(()=>f.create(f.payload()));await f.owner();await f.db.exec('rollback to revoked_company;release revoked_company');
});

test('closed and mismatched fiscal periods refuse current journal edits atomically',async t=>{
 await transaction(t);await f.assume();const id=await f.create(f.payload());const wrong=f.payload('ASI_DIA','2026-11');wrong.fiscal_period_id=10;
 await rejected(()=>f.update(id,wrong),'55000');
 await f.owner();await f.db.exec('update fiscal_periods set gl_closed=true where fiscal_period_id=10');await rejected(()=>f.update(id,f.payload('ASI_DIA','2026-11')),'55000');
});

test('the exact current TypeScript pure normalizers preserve pending rows and normalize all five automatic types without mutating input',async()=>{
 const rows=[...f.automaticTypes,'ASI_PEN'].map(tipo_asiento=>({tipo_asiento,mes_servicio:'2023-01',pais_servicio:'ID:1',nota_linea:'Synthetic preserved note'})),copy=structuredClone(rows);
 const dimensions=f.normalizer.normalizeJournalServiceDimensions(rows),monthsOnly=f.normalizer.normalizeJournalServiceMonths(rows);assert.deepEqual(rows,copy);assert.deepEqual(monthsOnly,dimensions);
 for(let index=0;index<5;index++){assert.notEqual(dimensions[index],rows[index]);assert.equal(dimensions[index].mes_servicio,'');assert.equal(Object.hasOwn(dimensions[index],'pais_servicio'),false);assert.equal(dimensions[index].nota_linea,rows[index].nota_linea);}
 assert.equal(dimensions[5],rows[5]);assert.equal(dimensions[5].mes_servicio,'2023-01');assert.equal(dimensions[5].pais_servicio,'ID:1');assert.match(f.normalizer.sourceSha256,/^[0-9a-f]{64}$/);
});

test('confirmed raw CSV across all six current types stores correct service dimensions and automatic local rate instead of the obsolete template rate',async t=>{
 await transaction(t);
 for(const kind of [...f.automaticTypes,'ASI_PEN']){
  const rows=f.csvRows(kind);await f.assume();const before=await f.snapshot();await f.assume();const proof=await f.preview(rows);assert.equal(proof.valid,true,JSON.stringify(proof.errors));assert.equal(proof.created,0);assert.deepEqual(await f.snapshot(),before);
  assert.equal(proof.entries[0].exchangeRate,'1');assert.equal(proof.entries[0].rateSource,'LOCAL');await f.assume();const saved=await f.importCsv(rows,proof);assert.equal(saved.valid,true,JSON.stringify(saved.errors));assert.equal(saved.created,1);
  const stored=await f.stored(saved.entries[0].journalId);assert.deepEqual(months(stored),kind==='ASI_PEN'?['2023-01','2023-02','2023-03']:Array(3).fill('2026-10'));assert.deepEqual(countries(stored),Array(3).fill(kind==='ASI_PEN'?1:null));assert.equal(Number(stored.header.exchange_rate),1);balanced(stored);
  if(kind!=='ASI_PEN'){const withoutCountry=rows.map(({pais_servicio,...row})=>row);await f.assume();const repeated=await f.preview(withoutCountry);assert.equal(repeated.alreadyImported,true);assert.equal(repeated.fingerprint,proof.fingerprint);assert.equal(repeated.entries[0].journalId,saved.entries[0].journalId);}
 }
});

test('CSV invalid pending month, missing or foreign country and invalid debit-credit preview preserve financial state',async t=>{
 await transaction(t);
 const mutations=[rows=>rows[0].mes_servicio='2026-13',rows=>rows[0].pais_servicio='',rows=>rows[0].pais_servicio='ID:999999',rows=>{rows[1].debito='4';rows[1].credito='4';}];
 for(let index=0;index<mutations.length;index++){const rows=f.csvRows('ASI_PEN','SYN-INVALID-'+index);mutations[index](rows);const before=await f.snapshot();await f.assume();const result=await f.preview(rows);assert.equal(result.valid,false);assert.ok(result.errors.length>0);assert.deepEqual(await f.snapshot(),before);}
});

test('legacy CSV confirmation and changed validation digest or native context cannot bypass the current proof boundary',async t=>{
 await transaction(t);const rows=f.csvRows();await f.assume();const proof=await f.preview(rows);assert.equal(proof.valid,true,JSON.stringify(proof.errors));
 await rejected(()=>f.value('select import_journal_csv($1::jsonb,false,1)value',[rows]),'55000');
 await rejected(()=>f.importCsv(rows,{...proof,validationDigest:'0'.repeat(64)}),'55000');
 await rejected(()=>f.importCsv(rows,proof),'42501',[1,1,2,1]);
 await rejected(()=>f.importCsv(rows,proof),'42501',[1,1,1,2]);
});

test('rolling back real manual and confirmed CSV writes restores financial rows, receipts and transactional counters together',async t=>{
 await transaction(t);const before=await f.snapshot();await f.assume();await f.db.exec('savepoint successful_writes');await f.create(f.payload());const rows=f.csvRows('ASI_NOM');const proof=await f.preview(rows);assert.equal(proof.valid,true,JSON.stringify(proof.errors));await f.importCsv(rows,proof);
 assert.notDeepEqual(await f.snapshot(),before);await f.db.exec('rollback to successful_writes;release successful_writes');assert.deepEqual(await f.snapshot(),before);
});

test('a derived GL failure rolls back source journal, numbering contexts and all financial rows atomically',async t=>{
 await transaction(t);await f.owner();await f.db.exec("create function synthetic_service_month_gl_failure()returns trigger language plpgsql as $$begin raise exception'SYNTHETIC_SERVICE_MONTH_GL_FAILURE';end$$;create trigger synthetic_service_month_gl_failure before insert on gl_impact for each row execute function synthetic_service_month_gl_failure()");
 await rejected(()=>f.create(f.payload()),'P0001');assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);
});

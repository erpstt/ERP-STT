import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated pending annual currency regressions accept no arguments.\n');process.exit(2);}
const {setupPendingInvoiceReclassificationIsolated}=await import('./fixtures/setup-pending-invoice-reclassification-isolated.mjs');
const migrationName='20261224071301_guard_pending_reclassification_currency_snapshots.sql';
const migrationBytes=await readFile(new URL('../supabase/migrations/'+migrationName,import.meta.url));
const migrationText=migrationBytes.toString('utf8');
assert.ok(Buffer.from(migrationText,'utf8').equals(migrationBytes),'Reviewed SQL must round-trip UTF-8');
const migration=migrationText.replace(/\r\n/g,'\n');
assert.equal(createHash('sha256').update(migration).digest('hex'),'7cfc11e2ed2aa70596c5b2d02a71e29216dc0de78038c69ef53629168a9f9ea0');
let f;
const evidence=[];
before(async()=>{f=await setupPendingInvoiceReclassificationIsolated();await assertRateTypes();});
after(async()=>{if(f)await f.close();});
let ratePrecisionEvidence;
async function assertRateTypes(){
 await f.owner();await f.db.exec('begin');
 try{
  const types=async()=>(await f.db.query("select a.attrelid::regclass::text relation,a.attname,format_type(a.atttypid,a.atttypmod)type from pg_attribute a where (a.attrelid,a.attname)in(('public.journal'::regclass,'exchange_rate'),('public.\"transaction\"'::regclass,'exchange_rate'),('public.pending_invoice_reclassification_items'::regclass,'historical_exchange_rate'))order by 1,2")).rows;
  const catalog=async()=>(await f.db.query("select (select md5(coalesce(jsonb_agg(to_jsonb(p)order by p.oid),'[]'::jsonb)::text)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not like 'pg_%' and n.nspname<>'information_schema')functions,(select md5(coalesce(jsonb_agg(to_jsonb(t)order by t.oid),'[]'::jsonb)::text)from pg_trigger t where not t.tgisinternal)triggers,(select md5(coalesce(jsonb_agg(jsonb_build_array(c.oid,c.relacl)order by c.oid),'[]'::jsonb)::text)from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not like 'pg_%' and n.nspname<>'information_schema')relation_acl,(select md5(coalesce(jsonb_agg(jsonb_build_array(a.attrelid,a.attnum,a.attacl)order by a.attrelid,a.attnum),'[]'::jsonb)::text)from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname not like 'pg_%' and n.nspname<>'information_schema')column_acl")).rows[0];
  const before=await types(),catalogBefore=await catalog(),exactCastRows={};
  for(const relation of ['public.journal','public.\"transaction\"']){
   exactCastRows[relation]=await f.value('select count(*)::int value from '+relation+' where exchange_rate is distinct from exchange_rate::numeric(24,10)');
   assert.equal(exactCastRows[relation],0,'No existing numeric rate may change or overflow at production precision');
  }
  // Test-schema fidelity only. These are the two rates confirmed numeric(24,10)
  // in hosted metadata; no shared fixture, production DDL or other types change.
  await f.db.exec('alter table public.journal alter column exchange_rate type numeric(24,10);alter table public.\"transaction\" alter column exchange_rate type numeric(24,10)');
  const after=await types(),catalogAfter=await catalog();assert.deepEqual(catalogAfter,catalogBefore);
  assert.equal(after.length,3);assert.ok(after.every(row=>row.type==='numeric(24,10)'));
  ratePrecisionEvidence={scope:'Only two PGlite test-schema rate typmods completed; not a full production schema mirror',before,after,exactCastRows,catalogBefore,catalogAfter};
  await f.db.exec('commit');
 }catch(error){await f.db.exec('rollback');throw error;}
}
async function tx(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');assert.equal(await f.contexts(),0);f.boundary.assertClean();});await f.assume();}
async function snapshot(){return(await f.db.query("select to_jsonb(p)-'prosrc' metadata,md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))body,has_function_privilege('anon',p.oid,'EXECUTE')anon_execute,has_function_privilege('authenticated',p.oid,'EXECUTE')authenticated_execute,has_function_privilege('service_role',p.oid,'EXECUTE')service_execute from pg_proc p where p.oid='pending_invoice_private.check_journal(bigint)'::regprocedure")).rows[0];}
async function denied(t,label,run,message,{checker=false}={}){
 await f.db.exec('savepoint expected_rejection');let captured;
 try{await assert.rejects(run,error=>{captured={label,code:error.code,message:error.message,where:error.where??null};assert.equal(error.code,'55000');assert.match(error.message,message);if(checker)assert.match(error.where??'',/pending_invoice_private\.check_journal\(bigint\)/,'The actual final checker must reject the injected state');return true;});}
 finally{await f.db.exec('rollback to savepoint expected_rejection;release savepoint expected_rejection');}
 assert.ok(captured);evidence.push(captured);t.diagnostic('PENDING_ANNUAL_REGRESSION_EVIDENCE '+JSON.stringify(captured));
}
async function migrationReject(t,label,mutate,message){
 await tx(t);await f.owner();const good=await snapshot(),financial=await f.state();
 await f.db.exec('savepoint incompatible_validator');
 try{await mutate();const invalid=await snapshot();await denied(t,label,()=>f.db.exec(migration),message);assert.deepEqual(await snapshot(),invalid,'Rejected migration preserves the exact incompatible source/attributes');assert.deepEqual(await f.state(),financial);}
 finally{await f.db.exec('rollback to savepoint incompatible_validator;release savepoint incompatible_validator');}
 assert.deepEqual(await snapshot(),good,'The reversible negative fixture restores every validator attribute and its body');
}

test('migration rejects an unknown validator body and preserves its catalog metadata',async t=>{
 await migrationReject(t,'unknown validator source',async()=>{const row=(await f.db.query("select p.prosrc,pg_get_functiondef(p.oid)definition from pg_proc p where p.oid='pending_invoice_private.check_journal(bigint)'::regprocedure")).rows[0];assert.equal(row.definition.split(row.prosrc).length,2);await f.db.exec(row.definition.replace(row.prosrc,row.prosrc+'\n-- Synthetic incompatible source, never used for financial posting.\n'));},/La fuente del validador de pendientes no es la esperada/);
});
test('migration rejects exposed authenticated EXECUTE without silently changing its ACL',async t=>{
 await migrationReject(t,'exposed validator ACL',()=>f.db.exec('grant execute on function pending_invoice_private.check_journal(bigint)to authenticated'),/El validador privado tiene ejecución expuesta/);
});
test('migration rejects an incompatible search_path and preserves all function attributes',async t=>{
 await migrationReject(t,'incompatible validator search_path',()=>f.db.exec('alter function pending_invoice_private.check_journal(bigint)set search_path=public,pg_temp'),/Los atributos del validador privado no son los esperados/);
});

function glMutation(column,delta){
 assert.ok(['debit_amount','credit_amount','debit_fx','credit_fx'].includes(column));assert.match(delta,/^\d+\.\d+$/);
 return `update public.gl_impact target set ${column}=target.${column}+${delta}::numeric
  where target.gl_impact_id=(select min(selected.gl_impact_id)from public.gl_impact selected where selected.transaction_id=v_transaction and selected.${column}>0);
  get diagnostics v_changed=row_count;
  if v_changed<>1 then raise exception using errcode='P1767',message='Synthetic annual fault did not change exactly one GL row';end if;`;
}
async function installLateFault(sql){
 await f.owner();await f.db.exec(`create function public.isolated_annual_currency_fault()returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $fault$
 declare v_transaction bigint;v_changed integer;
 begin
  select j.transaction_id into v_transaction from public.journal j where j.journal_id=new.reclassification_journal_id;
  if v_transaction is null or (select count(*)from public.gl_impact where transaction_id=v_transaction)<>4
    or not exists(select 1 from sequence_security_private.contexts)
    or not exists(select 1 from public.pending_invoice_reclassification_runs r where r.id=new.run_id and r.status='PROCESSING')
    or exists(select 1 from public.pending_invoice_reclassification_items i where i.reclassification_journal_id=new.reclassification_journal_id)then
   raise exception using errcode='P1767',message='Actual annual posting and capability stage was not reached';
  end if;
  ${sql}
  return new;
 end $fault$;
 create trigger isolated_annual_currency_fault before insert on public.pending_invoice_reclassification_items for each row execute function public.isolated_annual_currency_fault()`);
}
const faults=[
 {name:'local snapshot drift beyond .005',sql:glMutation('debit_amount','0.005001')+'\n'+glMutation('credit_amount','0.005001'),message:/El mayor no corresponde al asiento en moneda local/},
 {name:'original currency drift beyond .000001 with local amounts unchanged',sql:glMutation('debit_fx','0.000002')+'\n'+glMutation('credit_fx','0.000002'),message:/El mayor no concilia en moneda original/},
 {name:'annual original header drift beyond .000001',sql:"update public.journal set total_debit=total_debit+0.000002,total_credit=total_credit+0.000002 where journal_id=new.reclassification_journal_id;get diagnostics v_changed=row_count;if v_changed<>1 then raise exception using errcode='P1767',message='Synthetic annual header fault did not change one journal';end if;",message:/La cabecera anual no concilia en moneda original/},
 {name:'credit snapshot drift while debit and balance remain inside .005',sql:glMutation('debit_amount','0.004')+'\n'+glMutation('credit_amount','0.009'),message:/El mayor no corresponde al asiento en moneda local/}
];
for(const fault of faults)test('actual final annual checker rejects '+fault.name+' after real posting',async t=>{
 await tx(t);await f.source({amountOriginal:'100',rate:'1',currencyId:1});
 const before=await f.state();await installLateFault(fault.sql);await f.assume();
 await denied(t,fault.name,()=>f.execute(),fault.message,{checker:true});
 assert.deepEqual(await f.state(),before,'The selected financial relations and protected sequence counters roll back');assert.equal(await f.contexts(),0);
});

test('ten-decimal historical rates reach journal transaction and item while local snapshots stay exact',async t=>{
 await tx(t);await f.source({amountOriginal:'1000000',rate:'3.3333333333',currencyId:2});
 await f.assume();assert.equal((await f.preview()).canExecute,true);const result=await f.execute();assert.equal(result.journals.length,1);
 await f.owner();const jid=result.journals[0].journalId;
 const row=(await f.db.query(`select j.exchange_rate::text journal_rate,tr.exchange_rate::text transaction_rate,item.historical_exchange_rate::text item_rate,
  j.total_debit::text original_debit,j.total_credit::text original_credit,tr.total_amount::text transaction_original,
  item.local_amount::text item_local,item.foreign_amount::text item_original,
  (select sum(debit_amount)::text from gl_impact where transaction_id=j.transaction_id)local_debit,
  (select sum(credit_amount)::text from gl_impact where transaction_id=j.transaction_id)local_credit,
  (select sum(debit_fx)::text from gl_impact where transaction_id=j.transaction_id)original_gl_debit,
  (select sum(credit_fx)::text from gl_impact where transaction_id=j.transaction_id)original_gl_credit
  from journal j join public."transaction"tr using(transaction_id)join pending_invoice_reclassification_items item on item.reclassification_journal_id=j.journal_id where j.journal_id=$1`,[jid])).rows[0];
 const equal=async(actual,expected)=>assert.equal(await f.value('select $1::numeric=$2::numeric value',[actual,expected]),true);
 for(const value of[row.journal_rate,row.transaction_rate,row.item_rate])await equal(value,'3.3333333333');
 for(const value of[row.original_debit,row.original_credit,row.transaction_original,row.original_gl_debit,row.original_gl_credit])await equal(value,'2000000.000000');
 for(const value of[row.local_debit,row.local_credit])await equal(value,'6666666.666600');await equal(row.item_local,'3333333.333300');await equal(row.item_original,'1000000.000000');
 assert.equal(await f.value('select abs($1::numeric-2000000::numeric*3.333333::numeric)>.005 value',[row.local_debit]),true,'Six-decimal rate rederivation loses a material frozen amount');
 assert.equal(await f.contexts(),0);t.diagnostic('PENDING_ANNUAL_PRECISION_EVIDENCE '+JSON.stringify({ratePrecisionEvidence,stored:row,negativeCases:evidence.length,limits:'Eight additional cases only; not the full Bank cohort, physical concurrency, production DDL or native identity-sequence rollback'}));
});

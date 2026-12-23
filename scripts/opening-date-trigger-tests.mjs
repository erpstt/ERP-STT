import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated opening date trigger tests accept no arguments.\n');process.exit(2);}
const{setupOpeningDateTriggerIsolated}=await import('./fixtures/setup-opening-date-trigger-isolated.mjs');
let f;
before(async()=>{f=await setupOpeningDateTriggerIsolated();});
after(async()=>{if(f)await f.close();});
async function transaction(t){await f.db.exec('begin');await f.db.query("select set_config('app.opening_balance_internal','0',true)");t.after(()=>f.db.exec('rollback'));}
async function locked(run,pattern=/bloqueada.*apertura contable/i){
 const previous=await f.snapshot();await f.db.exec('savepoint expected_lock');
 try{await assert.rejects(run,error=>error.code==='P0001'&&pattern.test(error.message));}
 finally{await f.db.exec('rollback to savepoint expected_lock;release savepoint expected_lock');}
 assert.deepEqual(await f.snapshot(),previous,'Rejected writes preserve rows; PostgreSQL sequences are outside this snapshot');
}

test('both current function bodies remain exact, field-safe SECURITY DEFINER definitions',async t=>{
 await transaction(t);const{functions}=await f.catalog();
 assert.deepEqual(functions.map(row=>row.proname),['opening_date_hard_lock','prevent_before_opening_lock']);
 for(const row of functions){
  const original=f.definitions[row.proname],body=original.slice(original.indexOf('$$')+2,original.lastIndexOf('$$'));
  assert.equal(row.prosrc,body);assert.equal(row.prosecdef,true);assert.equal(row.owned_by_current_role,true);
  assert.deepEqual(row.proconfig,['search_path=public, pg_temp']);
  assert.match(row.prosrc,/to_jsonb\s*\(\s*new\s*\)/i);
  assert.doesNotMatch(row.prosrc,/\bnew\s*\.\s*(?:invoice_date|document_date|tran_date|journal_date|subsidiary_id|is_opening_balance)\b/i);
 }
});

test('five real hard-lock triggers keep their exact table, function, event and update-column bindings',async t=>{
 await transaction(t);const{triggers}=await f.catalog();
 const expected=f.hardTargets.map(target=>({tgname:target.trigger,table_name:target.table,function_name:'opening_date_hard_lock',event_mask:23,tgenabled:'O',update_columns:[target.date]})).sort((a,b)=>a.tgname.localeCompare(b.tgname));
 assert.deepEqual(triggers,expected);
});

test('all five distinct document shapes accept a date after opening without requiring other tables date fields',async t=>{
 await transaction(t);
 for(const target of f.hardTargets){
  const row=await f.insert(target.table);
  assert.ok(row[target.key]);assert.ok(Object.hasOwn(row,target.date));
  for(const field of ['tran_date','invoice_date','document_date','journal_date'])if(field!==target.date)assert.equal(Object.hasOwn(row,field),false);
  assert.equal(await f.value('select '+target.date+'::text value from public."'+target.table+'"where '+target.key+'=$1',[row[target.key]]),'2026-02-01');
 }
});

test('each real hard-lock trigger rejects both before and exactly on the posted opening date',async t=>{
 await transaction(t);
 for(const target of f.hardTargets)for(const date of ['2026-01-30','2026-01-31'])await locked(()=>f.insert(target.table,{date}));
});

test('UPDATE OF each document date enforces the lock and preserves accepted future updates',async t=>{
 await transaction(t);
 for(const target of f.hardTargets){
  const row=await f.insert(target.table);await locked(()=>f.updateDate(target.table,row[target.key],'2026-01-31'));
  await f.updateDate(target.table,row[target.key],'2026-02-02');
  assert.equal(await f.value('select '+target.date+'::text value from public."'+target.table+'"where '+target.key+'=$1',[row[target.key]]),'2026-02-02');
 }
});

test('company scope, non-POSTED runs and NULL tolerance follow the real function in synthetic row shapes',async t=>{
 await transaction(t);
 for(const target of f.hardTargets){
  await f.insert(target.table,{date:'2020-01-01',company:4});
  for(const status of ['DRAFT','VALIDATED','REVERSED']){
   await f.db.query('update opening_balance_runs set status=$1 where subsidiary_id=2',[status]);
   await f.insert(target.table,{date:'2020-01-01',company:2});
  }
  await locked(()=>f.insert(target.table,{date:'2026-02-01',company:3}));
  await f.insert(target.table,{date:null,company:1});
  await f.insert(target.table,{date:'2020-01-01',company:null});
 }
 // These shapes intentionally allow NULL to exercise the trigger's guards.
 // This does not assert that a production document schema accepts those rows.
});

test('the soft journal guard honors opening entries and handles an absent flag while hard guards still lock',async t=>{
 await transaction(t);
 const soft=/bloqueada.*saldos iniciales/i;
 await locked(()=>f.insert('journal',{date:'2026-01-31'}),soft);
 await locked(()=>f.insert('journal',{date:'2026-01-31',opening:null}),soft);
 await f.insert('journal',{date:'2026-01-31',opening:true});
 await locked(()=>f.insert('invoice',{date:'2026-01-31',opening:true}));
 await f.db.exec('alter table journal drop column is_opening_balance');
 await f.db.query("insert into journal(journal_date,subsidiary_id,note)values('2026-02-01',1,'Synthetic missing flag')");
 await locked(()=>f.db.query("insert into journal(journal_date,subsidiary_id,note)values('2026-01-31',1,'Synthetic missing flag')"),soft);
});

test('date-only trigger events permit unrelated updates but still reject explicitly targeting a locked date',async t=>{
 await transaction(t);
 await f.db.query("select set_config('app.opening_balance_internal','1',true)");
 const old=await f.insert('invoice',{date:'2026-01-15'});
 await f.db.query("select set_config('app.opening_balance_internal','0',true)");
 const updated=await f.updateNote('invoice',old.invoice_id,'Synthetic note only');assert.equal(updated.note,'Synthetic note only');
 await locked(()=>f.updateDate('invoice',old.invoice_id,'2026-01-15'));
});

test('the existing internal setting is tested only as its owning role and only the exact value one bypasses',async t=>{
 await transaction(t);
 assert.equal(await f.value('select current_user=session_user value'),true);
 for(const value of ['0','true','']){
  await f.db.query("select set_config('app.opening_balance_internal',$1,true)",[value]);
  await locked(()=>f.insert('invoice',{date:'2026-01-31'}));
  await locked(()=>f.insert('journal',{date:'2026-01-31'}),/bloqueada.*saldos iniciales/i);
 }
 await f.db.query("select set_config('app.opening_balance_internal','1',true)");
 await f.insert('invoice',{date:'2026-01-31'});await f.insert('journal',{date:'2026-01-31'});
 await f.db.query("select set_config('app.opening_balance_internal','0',true)");
 await locked(()=>f.insert('invoice',{date:'2026-01-31'}));
});

test('catalog inspection is read-only and the fixture has no posting, GL or Auth engine',async t=>{
 await transaction(t);const before=await f.snapshot(),first=await f.catalog(),second=await f.catalog();
 assert.deepEqual(second,first);assert.deepEqual(await f.snapshot(),before);
 const tables=(await f.rows("select table_name from information_schema.tables where table_schema='public'order by table_name")).map(row=>row.table_name);
 assert.deepEqual(tables,['chart_accounts','invoice','journal','opening_balance_runs','purchase_document','sales_document','subsidiaries','supplier_invoice','transaction','users']);
 assert.equal(await f.value("select to_regnamespace('auth')is null value"),true);
 assert.equal(await f.value("select to_regprocedure('opening_balance_post(bigint)')is null value"),true);
 assert.equal(await f.value("select to_regclass('public.gl_impact')is null value"),true);
});

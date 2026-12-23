import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated tax withholding base tests accept no arguments.\n');process.exit(2);}
const{setupTaxWithholdingBaseIsolated,withholdingBases,withholdingMoments}=await import('./fixtures/setup-tax-withholding-base-isolated.mjs');
let f;
before(async()=>{f=await setupTaxWithholdingBaseIsolated();});
after(async()=>{if(f)await f.close();});
async function transaction(t){await f.db.exec('begin');t.after(()=>f.db.exec('rollback'));}
async function rejected(run,code,constraint){
 const previous=await f.snapshot();await f.db.exec('savepoint expected_failure');
 try{await assert.rejects(run,error=>error.code===code&&(!constraint||error.constraint===constraint));}
 finally{await f.db.exec('rollback to savepoint expected_failure;release savepoint expected_failure');}
 assert.deepEqual(await f.snapshot(),previous,'Rejected writes preserve catalog rows; PostgreSQL sequences are outside this assertion');
}

test('real withholding columns keep nullable text semantics and no invented defaults',async t=>{
 await transaction(t);
 assert.deepEqual(await f.columns(),[
  {column_name:'withholding_application_moment',data_type:'text',is_nullable:'YES',column_default:null},
  {column_name:'withholding_calculation_base',data_type:'text',is_nullable:'YES',column_default:null}
 ]);
 const checks=await f.rows("select conname,convalidated from pg_constraint where conrelid='tax_codes'::regclass and conname in('tax_codes_withholding_base_valid','tax_codes_withholding_moment_valid')order by conname");
 assert.deepEqual(checks,[{conname:'tax_codes_withholding_base_valid',convalidated:true},{conname:'tax_codes_withholding_moment_valid',convalidated:true}]);
});

test('both real migrations backfill missing configuration, preserve configured withholding and clear ordinary codes',async t=>{
 await transaction(t);
 const before=new Map(f.historicalRows.map(row=>[row.tax_code_id,row]));
 assert.equal(before.get(f.seed.missing).withholding_calculation_base,null);
 assert.equal(before.get(f.seed.cleared).is_withholding,false);
 assert.equal(before.get(f.seed.cleared).withholding_application_moment,withholdingMoments[1]);
 const after=new Map((await f.snapshot()).map(row=>[row.tax_code_id,row]));
 assert.equal(after.get(f.seed.missing).withholding_calculation_base,withholdingBases[0]);
 assert.equal(after.get(f.seed.missing).withholding_application_moment,withholdingMoments[0]);
 assert.deepEqual(after.get(f.seed.preserved),before.get(f.seed.preserved));
 assert.equal(after.get(f.seed.cleared).withholding_calculation_base,null);
 assert.equal(after.get(f.seed.cleared).withholding_application_moment,null);
 assert.deepEqual(await f.consistent(),{withholding:2,configured:2,invalid:0});
});

test('all six real base and moment combinations satisfy the consistency diagnostic',async t=>{
 await transaction(t);
 for(const base of withholdingBases)for(const moment of withholdingMoments)await f.insert({withholding:true,base,moment});
 assert.deepEqual(await f.consistent(),{withholding:8,configured:8,invalid:0});
 assert.equal(await f.legacyInvalid(),0);
});

test('actual CHECK constraints reject unknown, empty and differently cased values without changing rows',async t=>{
 await transaction(t);
 for(const base of ['UNKNOWN','','subtotal antes de impuestos'])await rejected(()=>f.insert({withholding:true,base,moment:withholdingMoments[0]}),'23514','tax_codes_withholding_base_valid');
 for(const moment of ['UNKNOWN','','al aplicar el pago'])await rejected(()=>f.insert({withholding:true,base:withholdingBases[0],moment}),'23514','tax_codes_withholding_moment_valid');
});

test('the real flag preserves NOT NULL DEFAULT false instead of the looser shared metadata snapshot',async t=>{
 await transaction(t);
 const column=(await f.rows("select is_nullable,column_default from information_schema.columns where table_schema='public'and table_name='tax_codes'and column_name='is_withholding'"))[0];
 assert.deepEqual(column,{is_nullable:'NO',column_default:'false'});
 const ordinary=await f.insert();assert.equal(ordinary.is_withholding,false);
 assert.equal(ordinary.withholding_calculation_base,null);assert.equal(ordinary.withholding_application_moment,null);
 await rejected(()=>f.insert({withholding:null}),'23502');
});

test('ordinary tax codes cannot retain base or moment configuration under the real CHECKs',async t=>{
 await transaction(t);
 for(const data of [{base:withholdingBases[0]},{moment:withholdingMoments[0]},{base:withholdingBases[0],moment:withholdingMoments[0]}])await rejected(()=>f.insert({withholding:false,...data}),'23514');
});

test('NULL withholding configuration remains legal in the real schema but cannot masquerade as a passing diagnostic',async t=>{
 await transaction(t);
 const incomplete=[];
 for(const data of [{},{base:withholdingBases[0]},{moment:withholdingMoments[0]}])incomplete.push(await f.insert({withholding:true,...data}));
 // SQL CHECK accepts UNKNOWN and the old NOT IN predicate also produces
 // UNKNOWN. Keep that actual behavior visible; do not strengthen fixture DDL.
 assert.equal(await f.legacyInvalid(),0);
 assert.deepEqual(await f.inspect(),{withholding:5,configured:2,invalid:3});
 await assert.rejects(()=>f.consistent(),error=>error.code==='WITHHOLDING_CONFIGURATION_INCOMPLETE');
 for(const row of incomplete)await f.db.query('update tax_codes set withholding_calculation_base=$1,withholding_application_moment=$2 where tax_code_id=$3',[withholdingBases[0],withholdingMoments[0],row.tax_code_id]);
 assert.deepEqual(await f.consistent(),{withholding:5,configured:5,invalid:0});
});

test('flag transitions respect both real CHECKs and the diagnostic distinguishes newly incomplete withholding',async t=>{
 await transaction(t);
 await rejected(()=>f.db.query('update tax_codes set is_withholding=false where tax_code_id=$1',[f.seed.preserved]),'23514');
 await f.db.query('update tax_codes set is_withholding=false,withholding_calculation_base=null,withholding_application_moment=null where tax_code_id=$1',[f.seed.preserved]);
 assert.deepEqual(await f.consistent(),{withholding:1,configured:1,invalid:0});
 await f.db.query('update tax_codes set is_withholding=true where tax_code_id=$1',[f.seed.preserved]);
 assert.deepEqual(await f.inspect(),{withholding:2,configured:1,invalid:1});
 await assert.rejects(()=>f.consistent(),error=>error.code==='WITHHOLDING_CONFIGURATION_INCOMPLETE');
});

test('missing expected metadata fails before attempting the configuration query',async t=>{
 await transaction(t);await f.db.exec('alter table tax_codes rename column withholding_application_moment to synthetic_missing_moment');
 await assert.rejects(()=>f.inspect(),error=>error.code==='WITHHOLDING_SCHEMA_INCOMPLETE');
});

test('metadata diagnostics are read-only and install no invoice, workflow or Auth fixture',async t=>{
 await transaction(t);const before=await f.snapshot();
 await f.columns();await f.inspect();await f.consistent();await f.legacyInvalid();assert.deepEqual(await f.snapshot(),before);
 const tables=(await f.rows("select table_name from information_schema.tables where table_schema='public'order by table_name")).map(row=>row.table_name);
 assert.deepEqual(tables,['countries','subsidiaries','tax_agencies','tax_codes','tax_types']);
 assert.equal(await f.value("select to_regnamespace('auth')is null value"),true);
});

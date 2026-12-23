import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated Autorent account assignment tests accept no arguments.\n');process.exit(2);}
const {setupAutorentAccountAssignmentIsolated}=await import('./fixtures/setup-autorent-account-assignment-isolated.mjs');
let fixture;
before(async()=>{fixture=await setupAutorentAccountAssignmentIsolated();});
after(async()=>{if(fixture)await fixture.close();});
async function transaction(t){await fixture.db.exec('reset role;begin');t.after(()=>fixture.db.exec('rollback;reset role'));}
async function rejected(options,pattern){
 const before=await fixture.snapshot();await fixture.db.exec('savepoint expected_failure');
 try{await assert.rejects(()=>fixture.configure(options),pattern);}
 finally{await fixture.db.exec('rollback to savepoint expected_failure;release savepoint expected_failure');}
 assert.deepEqual(await fixture.snapshot(),before);
}
const links=company=>fixture.rows('select *from account_subsidiaries where subsidiary_id=$1 order by account_id',[company]);

test('the real named assignment trigger remains SECURITY DEFINER with its original helper ACL',async t=>{
 await transaction(t);
 const result=await fixture.rows("select t.tgname,p.prosecdef,p.proconfig from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='subsidiaries'::regclass and not t.tgisinternal order by t.tgname");
 assert.deepEqual(result.map(x=>x.tgname),['ensure_subsidiary_income_autorent_accounts_trigger','validate_subsidiary_income_autorent_trigger']);
 assert.equal(result[0].prosecdef,true);assert.deepEqual(result[0].proconfig,['search_path=public, pg_temp']);
 for(const role of ['anon','authenticated','service_role'])assert.equal(await fixture.value('select has_function_privilege($1,\'ensure_subsidiary_income_autorent_accounts()\',\'EXECUTE\')value',[role]),false);
});

test('enabling Autorent assigns only the two selected accounts and preserves other companies and catalogs',async t=>{
 await transaction(t);const prior=await fixture.snapshot();await fixture.configure();
 assert.deepEqual(await links(1),[{account_id:10,subsidiary_id:1,is_active:true},{account_id:20,subsidiary_id:1,is_active:true}]);
 const after=await fixture.snapshot();assert.deepEqual(after.countries,prior.countries);assert.deepEqual(after.chart_accounts,prior.chart_accounts);assert.deepEqual(await links(2),[{account_id:80,subsidiary_id:2,is_active:true}]);
 assert.equal(await fixture.value('select applies_income_autorent value from subsidiaries where subsidiary_id=1'),true);
 assert.equal(await fixture.value('select autorent_percentage::text value from subsidiaries where subsidiary_id=1'),'0.0110');
 assert.equal(await fixture.value('select count(*)::int value from account_subsidiaries where subsidiary_id=1 and account_id not in(10,20)'),0);
});

test('existing inactive assignments are reactivated once without deleting unrelated assignments',async t=>{
 await transaction(t);await fixture.db.exec('insert into account_subsidiaries values(10,1,false),(20,1,false),(80,1,false)');await fixture.configure();
 assert.deepEqual(await links(1),[{account_id:10,subsidiary_id:1,is_active:true},{account_id:20,subsidiary_id:1,is_active:true},{account_id:80,subsidiary_id:1,is_active:false}]);
});

test('repeating configuration is idempotent and does not duplicate account links',async t=>{
 await transaction(t);await fixture.configure();const before=await fixture.snapshot();await fixture.configure();assert.deepEqual(await fixture.snapshot(),before);
});

test('the original invalid active-account nature is rejected without changing any state',async t=>{
 await transaction(t);await rejected({active:30},/Activo.*naturaleza deudora/);
});

test('wrong active category, level, statement, inactive and nonposting accounts are all rejected',async t=>{
 await transaction(t);for(const account of [20,40,50,60,70,999])await rejected({active:account},/Activo.*naturaleza deudora/);
});

test('invalid passive accounts are rejected and an existing active link is preserved',async t=>{
 await transaction(t);await fixture.db.exec('insert into account_subsidiaries values(10,1,false)');
 for(const change of ["nature='Deudora'","category='Activo'","level=3","financial_statement='Estado de Resultados'","accepts_entries=false","is_inactive=true"]){
  await fixture.db.exec('savepoint invalid_passive');await fixture.db.exec('update chart_accounts set '+change+' where account_id=20');await rejected({},/Pasivo.*naturaleza acreedora/);await fixture.db.exec('rollback to invalid_passive;release invalid_passive');
 }
 await rejected({passive:999},/Pasivo.*naturaleza acreedora/);
});

test('a later country-validation failure rolls back the trigger-created links and company update together',async t=>{
 await transaction(t);await rejected({company:2},/solo puede activarse.*Colombia/);assert.deepEqual(await links(2),[{account_id:80,subsidiary_id:2,is_active:true}]);
});

test('invalid and absent rates cannot leave links behind after the assignment trigger',async t=>{
 await transaction(t);for(const rate of [null,'0','-0.0100','1.0001','NaN'])await rejected({rate},/tarifa.*factor mayor que cero/i);
});

test('missing or identical account pairs fail atomically',async t=>{
 await transaction(t);await rejected({active:null},/Activo/);await rejected({passive:null},/Pasivo/);await rejected({passive:10},/Pasivo/);assert.deepEqual(await links(1),[]);
});

test('ISO2, ISO3 and normalized Colombia name are accepted by the real validator',async t=>{
 await transaction(t);for(const company of [1,3,4]){await fixture.configure({company});assert.equal((await links(company)).length,2);assert.equal(await fixture.value('select applies_income_autorent value from subsidiaries where subsidiary_id=$1',[company]),true);}
});

test('disabling the feature neither assigns new accounts nor deletes existing selected links',async t=>{
 await transaction(t);await fixture.configure({company:2,enabled:false,active:null,passive:null,rate:null});assert.deepEqual(await links(2),[{account_id:80,subsidiary_id:2,is_active:true}]);
 await fixture.configure();const selected=await links(1);await fixture.configure({enabled:false,active:null,passive:null,rate:null});assert.deepEqual(await links(1),selected);
});

test('changing the selected account adds only that account and preserves the earlier links',async t=>{
 await transaction(t);await fixture.configure();await fixture.configure({active:80});assert.deepEqual((await links(1)).map(x=>x.account_id),[10,20,80]);assert.equal(await fixture.value('select autorent_active_account_id value from subsidiaries where subsidiary_id=1'),80);
});

test('a real validation failure restores an already enabled company and its prior account links',async t=>{
 await transaction(t);await fixture.configure();await rejected({rate:'0'},/tarifa/i);await rejected({active:30},/Activo/);assert.equal(await fixture.value('select applies_income_autorent value from subsidiaries where subsidiary_id=1'),true);
});

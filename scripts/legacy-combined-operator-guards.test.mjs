import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

assertIsolatedTestArgs();
const operators=[["fx-revaluation-db.mjs",["20260909090000_fx_revaluation.sql"]],["pending-invoice-reversal-tests.mjs",["20260914090000_pending_invoice_reversals.sql"]],["subsidiary-approvers.mjs",["20260908140000_subsidiary_approvers.sql"]],["actor-audit-tests.mjs",["20260913090000_actor_audit_engine.sql"]],["income-statement-matrix-tests.mjs",["20260913190000_income_statement_dimensions.sql","20260916140000_income_statement_accounting_period_columns.sql"]],["journal-type-tests.mjs",["20260913130000_fix_manual_journal_number_type.sql"]],["payment-request-supports-tests.mjs",["20260913150000_payment_request_supports.sql"]],["record-actor-audit-tests.mjs",["20260913110000_record_actor_audit_view.sql"]],["sales-withholding-tests.mjs",["20260913170000_sales_invoice_customer_withholdings.sql"]]];
const canary='P176-SYNTHETIC-COMBINED-OPERATOR';
function environment(){
  const os=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP)$/i.test(key)));
  return {...os,SUPABASE_URL:'https://synthetic-combined.invalid',SUPABASE_DB_PASSWORD:canary,PGPASSWORD:canary,SUPABASE_SERVICE_ROLE_KEY:canary,SMTP_PASSWORD:canary};
}
function run(file,args=[]){
  const result=spawnSync(process.execPath,['--import',new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href,fileURLToPath(new URL('./'+file,import.meta.url)),...args],{
    cwd:fileURLToPath(new URL('./fixtures/',import.meta.url)),env:environment(),encoding:'utf8',shell:false,windowsHide:true,timeout:7000,maxBuffer:65536});
  assert.ifError(result.error);assert.equal(result.signal,null);assert.doesNotMatch(result.stdout+result.stderr,/OPERATOR_GUARD_FORBIDDEN:/);
  assert.ok(!(result.stdout+result.stderr).includes(canary));assert.ok(!(result.stdout+result.stderr).includes('synthetic-combined.invalid'));return result;
}
function noEffects(value){assert.equal(value.loadsEnvironment,false);assert.equal(value.opensConnections,false);assert.equal(value.appliesSql,false);assert.equal(value.executionSupported,false);}

test('nine combined installers return only fixed raw migration manifests from a foreign CWD',async()=>{
  for(const[file,migrations]of operators){
    const expected=await Promise.all(migrations.map(async migration=>{const bytes=await readFile(new URL('../supabase/migrations/'+migration,import.meta.url));return{name:migration,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};}));
    for(const args of [[],['--dry-run']]){
      const result=run(file,args);assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');
      const value=JSON.parse(result.stdout);noEffects(value);assert.equal(value.mode,'preview');assert.equal(value.entrypoint,'scripts/'+file);
      assert.deepEqual(value.files,expected);
      assert.doesNotMatch(result.stdout,/create or replace function|set_config|user_company_sessions/i);
    }
  }
});
test('help never inspects migrations, environment or connection configuration',()=>{
  for(const[file]of operators)for(const args of [['--help'],['-h']]){
    const result=run(file,args);assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');
    const value=JSON.parse(result.stdout);noEffects(value);assert.equal(value.mode,'help');assert.deepEqual(value.files,[]);
  }
});
test('historical apply cannot run even when mixed with help, dry-run, test or destination',()=>{
  for(const[file]of operators)for(const args of [['--apply'],['--apply=true'],['--help','--apply'],['--dry-run','--apply'],['--test','--apply'],['--apply','--project-ref='+canary]]){
    const result=run(file,args);assert.equal(result.status,2);assert.equal(result.stdout,'');
    const failure=JSON.parse(result.stderr);assert.equal(failure.code,'APPLY_DISABLED');assert.equal(failure.loadsEnvironment,false);assert.equal(failure.opensConnections,false);assert.equal(failure.appliesSql,false);
  }
});
test('legacy test/local/verify modes, destinations and credential arguments cannot reopen a live path',()=>{
  for(const[file]of operators)for(const args of [['--test'],['--local'],['--verify'],['--live'],['--password='+canary],['--host=synthetic-combined.invalid'],['--target='+canary],['--project-ref='+canary]]){
    const result=run(file,args);assert.equal(result.status,2);assert.equal(result.stdout,'');
    const failure=JSON.parse(result.stderr);assert.equal(failure.code,'INVALID_ARGUMENTS');assert.equal(failure.loadsEnvironment,false);assert.equal(failure.opensConnections,false);assert.equal(failure.appliesSql,false);
  }
});
test('fixed preview rejects file substitution, traversal, repeated flags and positional inputs',()=>{
  for(const[file,migrations]of operators)for(const args of [[migrations[0]],['../'+migrations[0]],['--file='+migrations[0]],['--dry-run','--dry-run'],['--help','-h'],[canary]]){
    const result=run(file,args);assert.equal(result.status,2);assert.equal(result.stdout,'');assert.equal(JSON.parse(result.stderr).code,'INVALID_ARGUMENTS');
  }
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

assertIsolatedTestArgs();
const preloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const cwd=fileURLToPath(new URL('./fixtures/',import.meta.url));
const entries=[['test-permission-catalog-db.mjs',4],['test-payment-notifications-db.mjs',11]];
const canary='SYNTHETIC-P176-CATALOG-OUTBOX-CANARY',host='p176-isolation.example.invalid';
function osEnvironment(){
 const env={};for(const key of ['PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT','TEMP','TMP','TMPDIR'])if(typeof process.env[key]==='string')env[key]=process.env[key];return env;
}
function canaryEnvironment(){return {...osEnvironment(),NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'true',SUPABASE_URL:'https://'+host,SUPABASE_DB_HOST:host,SUPABASE_DB_PASSWORD:canary,SUPABASE_SERVICE_ROLE_KEY:canary,PGPASSWORD:canary,DATABASE_URL:'postgresql://synthetic:'+canary+'@'+host+'/synthetic',ERP_TEST_PASSWORD:canary,SMTP_PASSWORD:canary};}
function child(args,env){
 const result=spawnSync(process.execPath,['--import',preloader,...args],{cwd,env,shell:false,encoding:'utf8',timeout:90_000,killSignal:'SIGKILL',maxBuffer:512*1024,stdio:['ignore','pipe','pipe'],windowsHide:true});
 assert.equal(result.error,undefined,'Isolated child must complete');assert.equal(result.signal,null);
 for(const output of [result.stdout,result.stderr]){assert.equal(output.includes(canary),false);assert.equal(output.includes(host),false);assert.doesNotMatch(output,/OPERATOR_GUARD_FORBIDDEN:/);}
 return result;
}
const variants=[['--help'],['-h'],['--dry-run'],['--verify'],['--live'],['--apply'],['--apply=true'],['--help','--apply'],['--project-ref='+canary],['--host='+host],['--password='+canary],['--token='+canary],['--url=https://'+host],['--file='+canary],['../'+canary+'.sql'],['--dry-run','--dry-run'],['--unknown='+canary]];
for(const [file,count]of entries){
 const script=fileURLToPath(new URL('./'+file,import.meta.url));
 test(file+' rejects live/apply/target/credential arguments before fixture imports or IO',()=>{
  for(const args of variants){const result=child([script,...args],canaryEnvironment());assert.equal(result.status,1);assert.equal(result.stdout,'');assert.match(result.stderr,/INVALID_ARGUMENTS/);}
 });
 test(file+' runs its complete default suite with credential canaries and live IO blocked',()=>{
  const result=child(['--test-reporter=tap',script],canaryEnvironment());assert.equal(result.status,0,result.stderr);assert.match(result.stdout,new RegExp('# tests '+count+'\\b'));assert.match(result.stdout,/# fail 0\b/);assert.match(result.stdout,/# skipped 0\b/);
 });
}
test('default Node discovery of both converted entries executes only isolated SQL regressions',()=>{
 const result=child(['--test','--test-concurrency=1','--test-reporter=tap',...entries.map(([file])=>fileURLToPath(new URL('./'+file,import.meta.url)))],{...osEnvironment(),NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false'});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/# tests 15\b/);assert.match(result.stdout,/# fail 0\b/);assert.match(result.stdout,/# skipped 0\b/);
});

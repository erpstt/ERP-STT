import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

assert.deepEqual(process.argv.slice(2),[],'Only the isolated retirement guard is supported');
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),base=path.join(root,'.local-tools');
const canary='SYNTHETIC-P176-PDF-TEMPLATE-DO-NOT-READ',env={};
for(const key of ['SystemRoot','WINDIR','COMSPEC','PATHEXT','PATH','TEMP','TMP'])if(process.env[key]!==undefined)env[key]=process.env[key];
Object.assign(env,{PGPASSWORD:canary,PGHOST:'synthetic.invalid',DATABASE_URL:canary,SUPABASE_URL:'https://synthetic-p176.supabase.co',SUPABASE_DB_PASSWORD:canary,SUPABASE_SERVICE_ROLE_KEY:canary,SMTP_PASSWORD:canary});
const invocations=[[],['--help'],['--dry-run'],['--apply'],['--apply=true'],['--project-ref='+canary],['--password='+canary],['--host=synthetic.invalid'],['--file='+canary],['../'+canary+'.sql'],['--live'],['--verify-only'],['--verify-only=true'],['--verify-only','--apply'],['--local'],['--env-file',canary],['--import',canary],['--project-ref',canary,'--confirm-project-ref',canary]];

test('retired stored-template smoke blocks all 18 invocations before environment, PG or network',()=>{
 assert.equal(fs.realpathSync(root),root);if(!fs.existsSync(base))fs.mkdirSync(base);assert.equal(fs.realpathSync(base),base);assert.ok(!fs.lstatSync(base).isSymbolicLink());
 const cwd=fs.realpathSync(fs.mkdtempSync(path.join(base,'retired-pdf-template-entry-')));assert.equal(path.dirname(cwd),base);assert.deepEqual(fs.readdirSync(cwd),[]);
 try{for(const args of invocations){
  const child=spawnSync(process.execPath,['--import',new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href,'--',fileURLToPath(new URL('./pdf-template-tests.mjs',import.meta.url)),...args],{cwd,env,encoding:'utf8',timeout:5000,maxBuffer:65536,stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false});
  assert.equal(child.error,undefined);assert.equal(child.signal,null);assert.equal(child.status,2);assert.equal(child.stdout,'');assert.ok(!child.stderr.includes(canary));assert.ok(!child.stderr.includes('OPERATOR_GUARD_FORBIDDEN:'));
  const result=JSON.parse(child.stderr);assert.equal(result.code,'OPERATOR_RETIRED');assert.equal(result.mode,'blocked');assert.equal(result.entrypoint,'scripts/pdf-template-tests.mjs');
  for(const capability of ['appliesSql','loadsEnvironment','opensConnections','executionSupported'])assert.equal(result[capability],false);
  assert.deepEqual(fs.readdirSync(cwd),[]);
 }}finally{
  assert.equal(fs.realpathSync(cwd),cwd);assert.equal(path.dirname(cwd),base);assert.ok(path.basename(cwd).startsWith('retired-pdf-template-entry-'));assert.ok(!fs.lstatSync(cwd).isSymbolicLink());assert.deepEqual(fs.readdirSync(cwd),[]);fs.rmdirSync(cwd);
 }
});

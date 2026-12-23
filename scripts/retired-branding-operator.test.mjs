import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

assertIsolatedTestArgs();
const canary='SYNTHETIC-P117-PRIVATE-DO-NOT-READ';
const env={};for(const key of ['SystemRoot','WINDIR','COMSPEC','PATHEXT','PATH','TEMP','TMP'])if(process.env[key]!==undefined)env[key]=process.env[key];
Object.assign(env,{PGPASSWORD:canary,SUPABASE_URL:'https://synthetic-p117.supabase.co',SUPABASE_DB_PASSWORD:canary,SUPABASE_SERVICE_ROLE_KEY:canary,SMTP_PASSWORD:canary});
const originalInvocations=[[],['--help'],['--dry-run'],['--apply'],['--apply=true'],['--project-ref='+canary],['--password='+canary],['--host=synthetic-p117.supabase.co'],['--file='+canary],['../'+canary+'.sql'],['--live']];
const invocations=[...originalInvocations,['--verify-only'],['--verify-only=true'],['--verify-only','--apply'],['--local'],['--env-file',canary],['--import',canary],['--project-ref',canary,'--confirm-project-ref',canary]];
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),base=path.join(root,'.local-tools');
function blockedInvocations(entrypoint){
  assert.equal(fs.realpathSync(root),root);if(!fs.existsSync(base))fs.mkdirSync(base);assert.equal(fs.realpathSync(base),base);assert.ok(!fs.lstatSync(base).isSymbolicLink());
  const directory=fs.realpathSync(fs.mkdtempSync(path.join(base,'retired-branding-entry-')));assert.equal(path.dirname(directory),base);assert.deepEqual(fs.readdirSync(directory),[]);
  try{for(const args of invocations){
    const child=spawnSync(process.execPath,['--import',new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href,'--',fileURLToPath(new URL('./'+entrypoint,import.meta.url)),...args],{cwd:directory,env,encoding:'utf8',timeout:5000,maxBuffer:64*1024,stdio:['ignore','pipe','pipe'],windowsHide:true});
    if(child.error)throw child.error;assert.equal(child.signal,null);assert.equal(child.status,2);assert.equal(child.stdout,'');assert.ok(!child.stderr.includes(canary));assert.ok(!child.stderr.includes('OPERATOR_GUARD_FORBIDDEN:'));
    const result=JSON.parse(child.stderr);assert.equal(result.code,'OPERATOR_RETIRED');assert.equal(result.mode,'blocked');for(const key of ['appliesSql','loadsEnvironment','opensConnections','executionSupported'])assert.equal(result[key],false);
    if(entrypoint==='test-gentia-brand-db.mjs')assert.equal(result.entrypoint,'scripts/test-gentia-brand-db.mjs');assert.deepEqual(fs.readdirSync(directory),[]);
  }}finally{assert.equal(fs.realpathSync(directory),directory);assert.equal(path.dirname(directory),base);assert.ok(path.basename(directory).startsWith('retired-branding-entry-'));assert.ok(!fs.lstatSync(directory).isSymbolicLink());assert.deepEqual(fs.readdirSync(directory),[]);fs.rmdirSync(directory);}
}
test('the retired fixed-project branding installer rejects every invocation without reading credentials or opening IO',()=>{
  blockedInvocations('apply-subsidiary-branding-migration.mjs');
});
test('the retired historical branding database test blocks verification and apply before arguments, credentials or IO',()=>{
  blockedInvocations('test-gentia-brand-db.mjs');
});

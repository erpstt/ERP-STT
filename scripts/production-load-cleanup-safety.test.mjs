import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,realpath,lstat,readdir,rmdir} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {cleanupScenarios}=await import('./fixtures/production-load-cleanup-runtime.mjs');
const fixture=new URL('./fixtures/production-load-cleanup-runtime.mjs',import.meta.url).href;
const preloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const workspace=await realpath(fileURLToPath(new URL('../',import.meta.url))),base=join(workspace,'.local-tools');
let directory;
before(async()=>{
 try{const item=await lstat(base);assert.ok(item.isDirectory()&&!item.isSymbolicLink());}catch(error){if(error.code!=='ENOENT')throw error;await mkdir(base);}
 assert.equal(await realpath(base),base);
 directory=await realpath(await mkdtemp(join(base,'p176-production-cleanup-')));
 assert.equal(dirname(directory),base);assert.ok(basename(directory).startsWith('p176-production-cleanup-'));assert.deepEqual(await readdir(directory),[]);
});
after(async()=>{
 if(!directory)return;assert.equal(await realpath(base),base);assert.equal(await realpath(directory),directory);
 assert.equal((await lstat(directory)).isSymbolicLink(),false);assert.equal(dirname(directory),base);assert.deepEqual(await readdir(directory),[]);await rmdir(directory);
});
const environment=()=>{
 const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 return {...env,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false'};
};
for(const scenario of cleanupScenarios)test('actual production runtime cleanup preserves ownership: '+scenario,async()=>{
 const code=`import {runSyntheticCleanupScenario} from ${JSON.stringify(fixture)};console.log(JSON.stringify(await runSyntheticCleanupScenario(${JSON.stringify(scenario)})));`;
 const child=spawnSync(process.execPath,['--import',preloader,'--input-type=module','--eval',code],{cwd:directory,env:environment(),shell:false,windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:128*1024,stdio:['ignore','pipe','pipe']});
 assert.equal(child.error,undefined);assert.equal(child.signal,null);assert.equal(child.status,0,child.stderr);assert.equal(child.stderr,'');
 assert.doesNotMatch(child.stdout,/OPERATOR_GUARD_FORBIDDEN|fake-database|fake-service|synthetic-prior-hash/);
 const result=JSON.parse(child.stdout);assert.equal(result.scenario,scenario);assert.equal(result.unexpectedIo,0);
 assert.equal(result.stopped,true);assert.equal(result.closed,true);assert.equal(result.stateMatchesExpected,true);assert.equal(result.priorHistoriesPreserved,true);assert.equal(result.fullWorkloadExecuted,false);
 if(scenario==='forged-configuration'){
  assert.equal(result.clients,0);assert.equal(result.authCreates,0);assert.equal(result.preparationDml,0);assert.equal(result.cleanupDml,0);
 }else{assert.equal(result.clients,1);assert.equal(result.connections,1);assert.equal(result.ended,1);assert.equal(result.secretConfigurationFrozen,true);}
 if(scenario.startsWith('existing-')||['missing-role','missing-company'].includes(scenario)){
  assert.equal(result.authCreates,0);assert.equal(result.authDeletes,0);assert.equal(result.preparationDml,0);assert.equal(result.cleanupDml,0);assert.equal(result.ownershipLocks,0);
 }
 if(['auth-failure','invalid-auth-id'].includes(scenario)){
  assert.equal(result.authCreates,1);assert.equal(result.authDeletes,0);assert.equal(result.preparationDml,0);assert.equal(result.cleanupDml,0);
 }
 if(['prepare-update-failure','prepare-insert-failure','claim-race'].includes(scenario)||scenario.startsWith('race-')){
  assert.equal(result.authCreates,1);assert.equal(result.authDeletes,1);assert.equal(result.claims,1);assert.equal(result.claimGuardsPresent,true);assert.equal(result.cleanupDml,0);assert.equal(result.cleanupDeletes,0);
  assert.equal(result.claimedRows,scenario==='prepare-insert-failure'?1:0);
 }
 if(['owned-cleanup','modern-service-key','commit-reply-lost'].includes(scenario)){
  assert.equal(result.authCreates,1);
  assert.equal(result.claimedRows,1);assert.equal(result.authDeletes,1);assert.equal(result.ownershipLocks,1);assert.equal(result.cleanupDeletes,8);assert.equal(result.cleanupDml,9);
  assert.equal(result.loginAttempts,scenario==='commit-reply-lost'?0:1);
 }
 if(scenario.startsWith('lost-')){
  assert.equal(result.claimedRows,1);assert.equal(result.authDeletes,1);assert.equal(result.ownershipLocks,1);assert.equal(result.cleanupDeletes,0);assert.equal(result.cleanupDml,0);
 }
 assert.deepEqual(await readdir(directory),[]);
});

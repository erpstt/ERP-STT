import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,realpath,lstat,readdir,writeFile,unlink,rmdir,readFile} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const names=['test-opening-fixed-assets-permissions.mjs','test-opening-fixed-assets-migration.mjs','test-replicate-asset-categories.mjs'];
const files=names.map(name=>fileURLToPath(new URL('./'+name,import.meta.url)));
const fixture=new URL('./fixtures/isolated-fixed-asset-operator-runtime.mjs',import.meta.url).href;
const preloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const workspace=await realpath(fileURLToPath(new URL('../',import.meta.url))),base=join(workspace,'.local-tools');
const canary='P176_ASSET_PRIVATE_CANARY',hostname='p176-poison-asset.invalid';
const environment=()=>{
 const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 return {...env,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'false',EMAIL_NOTIFICATIONS_ENABLED:'true',SUPABASE_URL:'https://'+hostname,SUPABASE_DB_HOST:hostname,SUPABASE_DB_PASSWORD:canary,SUPABASE_SERVICE_ROLE_KEY:canary,PGPASSWORD:canary,DATABASE_URL:'postgresql://synthetic:'+canary+'@'+hostname+'/synthetic',SMTP_PASSWORD:canary,ERP_TEST_PASSWORD:canary};
};
let directory;
before(async()=>{
 try{const item=await lstat(base);assert.ok(item.isDirectory()&&!item.isSymbolicLink());}
 catch(error){if(error.code!=='ENOENT')throw error;await mkdir(base);}
 assert.equal(await realpath(base),base);
 directory=await realpath(await mkdtemp(join(base,'p176-asset-entry-')));assert.equal(dirname(directory),base);assert.ok(basename(directory).startsWith('p176-asset-entry-'));
 await writeFile(join(directory,'.env'),'SUPABASE_DB_PASSWORD='+canary+'\nSMTP_PASSWORD='+canary+'\n');
});
after(async()=>{
 if(!directory)return;
 assert.equal(await realpath(base),base);assert.equal(await realpath(directory),directory);assert.equal(dirname(directory),base);
 assert.equal((await lstat(directory)).isSymbolicLink(),false);assert.deepEqual(await readdir(directory),['.env']);assert.equal((await lstat(join(directory,'.env'))).isSymbolicLink(),false);
 await unlink(join(directory,'.env'));await rmdir(directory);
});
function execute(args,{preload=false}={}){
 const result=spawnSync(process.execPath,[...(preload?['--import',preloader]:[]),...args],{cwd:directory,env:environment(),shell:false,windowsHide:true,encoding:'utf8',timeout:40000,maxBuffer:512*1024,stdio:['ignore','pipe','pipe']});
 assert.equal(result.error,undefined);assert.equal(result.signal,null);
 for(const text of [canary,hostname])assert.equal((result.stdout+result.stderr).includes(text),false);
 return result;
}
const directories=async()=>new Set((await readdir(base)).filter(name=>name.startsWith('p176-fixed-asset-operator-')));
for(const[label,args]of [['help',['--help']],['apply',['--apply']],['live',['--live']],['target',['--url=https://'+hostname]],['password',['--password='+canary]],['connection',['postgresql://'+hostname+'/'+canary]]]){
 for(const[index,file]of files.entries())test(names[index]+' rejects '+label+' before imports, credentials and CWD changes',async()=>{
  const before=await directories(),result=execute([file,...args],{preload:true});
  assert.equal(result.status,1);assert.equal(result.stdout,'');assert.match(result.stderr,/INVALID_ARGUMENTS/);assert.doesNotMatch(result.stderr,/OPERATOR_GUARD_FORBIDDEN|P176_ASSET_BLOCKED/);assert.deepEqual(await directories(),before);
 });
}
for(const[index,file]of files.entries())test(names[index]+' ignores poisoned configuration and a foreign synthetic .env',async()=>{
 const before=await directories(),result=execute(['--test-reporter=tap',file],{preload:true}),expected=[11,12,10][index];
 assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stderr,/OPERATOR_GUARD_FORBIDDEN|P176_ASSET_BLOCKED/);
 assert.match(result.stdout,new RegExp('# tests '+expected+'\\s'));assert.match(result.stdout,new RegExp('# pass '+expected+'\\s'));assert.match(result.stdout,/# fail 0\s/);assert.match(result.stdout,/# skipped 0\s/);
 assert.equal(await readFile(join(directory,'.env'),'utf8'),'SUPABASE_DB_PASSWORD='+canary+'\nSMTP_PASSWORD='+canary+'\n');assert.deepEqual(await directories(),before);
});
const probes=[
 ['environment-file',"process.loadEnvFile('.env')"],
 ['environment-file-read',"(await import('node:fs')).readFileSync('.env')"],
 ['network',"(await import('node:net')).connect(9,'127.0.0.1')"],
 ['dns',"await (await import('node:dns/promises')).resolve4('synthetic.invalid')"],
 ['fetch',"await fetch('https://unexpected-asset.invalid')"],
 ['database-import',"await import('pg')"],
 ['child-process',"(await import('node:child_process')).spawn(process.execPath,['-e','process.exit(0)'])"],
 ['browser-import',"await import('@playwright/test')"],
 ['worker-import',"await import('node:worker_threads')"],
 ['mail-import',"await import('nodemailer')"],
];
for(const[name,operation]of probes)test('asset harness makes a caught forbidden '+name+' attempt fail the process',async()=>{
 const before=await directories();
 const code='import {isolatedFixedAssetOperatorRuntime} from '+JSON.stringify(fixture)+';const runtime=await isolatedFixedAssetOperatorRuntime();try{'+operation+';}catch{}let blocked=false;try{await runtime.close();}catch{blocked=true;}if(!blocked)throw Error("Forbidden attempt was lost");console.log("P176_ASSET_GUARD_CAUGHT");';
 const result=execute(['--input-type=module','-e',code]);assert.equal(result.status,86);assert.match(result.stdout,/P176_ASSET_GUARD_CAUGHT/);assert.match(result.stderr,/P176_ASSET_BLOCKED:/);assert.deepEqual(await directories(),before);
});

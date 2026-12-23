import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp,realpath,lstat,readdir,writeFile,unlink,rmdir} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('./test-tax-calendar-storage.mjs',import.meta.url));
const fixture=new URL('./fixtures/isolated-tax-calendar-storage-runtime.mjs',import.meta.url).href;
const preloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const workspace=await realpath(fileURLToPath(new URL('../',import.meta.url)));
const base=join(workspace,'.local-tools');
const canary='P176_STORAGE_ENTRY_PRIVATE_CANARY',hostname='p176-poison-storage.invalid';
const parentEnvironment=()=>Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key)));
const environment=()=>({...parentEnvironment(),NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'false',EMAIL_NOTIFICATIONS_ENABLED:'true',SUPABASE_URL:'https://'+hostname,SUPABASE_DB_HOST:hostname,SUPABASE_DB_PASSWORD:canary,SUPABASE_SERVICE_ROLE_KEY:canary,PGPASSWORD:canary,SMTP_PASSWORD:canary,ERP_TEST_PASSWORD:canary});
let directory;
before(async()=>{
  assert.equal(await realpath(base),base);assert.equal((await lstat(base)).isSymbolicLink(),false);
  directory=await realpath(await mkdtemp(join(base,'p176-storage-entry-')));
  assert.equal(dirname(directory),base);assert.ok(basename(directory).startsWith('p176-storage-entry-'));
  await writeFile(join(directory,'.env'),'SUPABASE_DB_PASSWORD='+canary+'\nSMTP_PASSWORD='+canary+'\n');
});
after(async()=>{
  if(!directory)return;
  assert.equal(await realpath(base),base);assert.equal(await realpath(directory),directory);
  assert.equal(dirname(directory),base);assert.equal((await lstat(directory)).isSymbolicLink(),false);
  assert.deepEqual(await readdir(directory),['.env']);assert.equal((await lstat(join(directory,'.env'))).isSymbolicLink(),false);
  await unlink(join(directory,'.env'));await rmdir(directory);
});
function execute(args,{preload=false}={}){
  const result=spawnSync(process.execPath,[...(preload?['--import',preloader]:[]),...args],{cwd:directory,env:environment(),encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:256*1024,stdio:['ignore','pipe','pipe']});
  assert.equal(result.error,undefined);assert.equal(result.signal,null);
  assert.ok(!result.stdout.includes(canary)&&!result.stderr.includes(canary));
  assert.ok(!result.stdout.includes(hostname)&&!result.stderr.includes(hostname));
  return result;
}
const ownedRuntimeDirectories=async()=>new Set((await readdir(base)).filter(name=>name.startsWith('p176-tax-storage-')));

for(const [label,args] of [['help',['--help']],['apply',['--apply']],['live',['--live']],['target',['--url=https://'+hostname]],['password',['--password='+canary]],['connection string',['postgresql://'+hostname+'/'+canary]]]){
  test('calendar Storage entry rejects '+label+' before loading configuration or creating a runtime',async()=>{
    const before=await ownedRuntimeDirectories();
    const result=execute([script,...args],{preload:true});
    assert.equal(result.status,1);assert.equal(result.stdout,'');
    assert.match(result.stderr,/INVALID_ARGUMENTS/);assert.doesNotMatch(result.stderr,/OPERATOR_GUARD_FORBIDDEN|P176_STORAGE_BLOCKED/);
    assert.deepEqual(await ownedRuntimeDirectories(),before);
  });
}

test('the converted default entry runs safely with poisoned environment and a foreign synthetic .env',async()=>{
  const before=await ownedRuntimeDirectories(),result=execute(['--test-reporter=tap',script],{preload:true});
  assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stderr,/OPERATOR_GUARD_FORBIDDEN|P176_STORAGE_BLOCKED/);
  assert.match(result.stdout,/# tests 16\s/);assert.match(result.stdout,/# pass 16\s/);assert.match(result.stdout,/# fail 0\s/);
  assert.deepEqual(await ownedRuntimeDirectories(),before);
});

const probes=[
  ['environment-file',"process.loadEnvFile('.env')"],
  ['environment-file-read',"(await import('node:fs')).readFileSync('.env')"],
  ['network',"(await import('node:net')).connect(9,'127.0.0.1')"],
  ['dns',"await (await import('node:dns/promises')).resolve4('synthetic.invalid')"],
  ['fetch-target',"await fetch('https://unexpected-storage.invalid')"],
  ['database-import',"await import('pg')"],
  ['child-process',"(await import('node:child_process')).spawn(process.execPath,['-e','process.exit(0)'])"],
  ['browser-import',"await import('@playwright/test')"],
  ['worker-import',"await import('node:worker_threads')"],
  ['mail-transport',"(await import('nodemailer')).default.createTransport({})"]
];
for(const [name,operation] of probes)test('calendar Storage runtime records even a caught forbidden '+name+' attempt',async()=>{
  const before=await ownedRuntimeDirectories();
  const code=`import {isolatedTaxCalendarStorageRuntime} from ${JSON.stringify(fixture)}; const runtime=await isolatedTaxCalendarStorageRuntime(); try { ${operation}; } catch {} let blocked=false; try { await runtime.close(); } catch { blocked=true; } if(!blocked) throw Error('Guard did not record the forbidden attempt'); console.log('P176_STORAGE_GUARD_CAUGHT');`;
  const result=execute(['--input-type=module','-e',code]);
  assert.equal(result.status,86);assert.match(result.stdout,/P176_STORAGE_GUARD_CAUGHT/);assert.match(result.stderr,/P176_STORAGE_BLOCKED:/);
  assert.deepEqual(await ownedRuntimeDirectories(),before);
});

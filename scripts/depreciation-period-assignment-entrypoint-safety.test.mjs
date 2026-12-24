if(process.argv.length!==2){process.stderr.write('depreciation period assignment guard tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test},fs,path,{spawnSync},{fileURLToPath}]=await Promise.all([
 import('node:assert/strict'),import('node:test'),import('node:fs'),import('node:path'),import('node:child_process'),import('node:url')
]);

const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const base=path.join(root,'.local-tools');
const entry=fileURLToPath(new URL('./test-depreciation-period-assignment.mjs',import.meta.url));
const sharedPreloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const isolationRuntime=new URL('./fixtures/isolated-fixed-asset-operator-runtime.mjs',import.meta.url).href;
// Positive modes wait for the actual adjacent-period preview cohort to pass.
// Frozen from the direct current-engine preview cohort: 4/4 parents.
const expectedFunctionalTests=4;
const canary='P176-SYNTHETIC-DEPRECIATION-PERIOD-MUST-NOT-READ';
const fakeHost='p176-depreciation-period-never-connect.invalid';
// The source under test must never create a process, import a mail transport or
// load a browser/worker. The shared preloader supplies the credential, env-file,
// database-import and network barriers. Keep both barriers sticky after catch.
const capabilityPreloader='data:text/javascript,'+encodeURIComponent(`
 await import(${JSON.stringify(sharedPreloader)});
 const{registerHooks,syncBuiltinESMExports}=await import('node:module');
 const child=await import('node:child_process');
 let attempted=false;
 const deny=()=>{attempted=true;throw Error('P176_DEPRECIATION_PERIOD_GUARD_FORBIDDEN_CAPABILITY');};
 for(const name of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child.default[name]=deny;
 if(typeof process.execve==='function')process.execve=deny;
 syncBuiltinESMExports();
 registerHooks({resolve(specifier,context,next){
  // The unchanged isolation runtime imports this already-patched builtin only
  // to install its own process barrier. No operator or probe gets that import.
  if(/^(?:node:)?child_process$/.test(specifier)&&context.parentURL===${JSON.stringify(isolationRuntime)})return next(specifier,context);
  if(/^(?:node:)?(?:worker_threads|child_process)$|^(?:nodemailer|playwright(?:-core)?|puppeteer(?:-core)?|@playwright\\/test)(?:\\/|$)/.test(specifier))return deny();
  const result=next(specifier,context);
  if(/\\/node_modules\\/(?:nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\\/|\\/node_modules\\/@playwright\\//.test(result.url.replaceAll('\\\\','/')))return deny();
  return result;
 }});
 process.on('exit',()=>{if(attempted){process.stderr.write('P176_DEPRECIATION_PERIOD_GUARD_FORBIDDEN_CAPABILITY\\n');process.exitCode=87;}});
`);
const argumentPreloader='data:text/javascript,'+encodeURIComponent(`
 await import(${JSON.stringify(capabilityPreloader)});
 const{registerHooks}=await import('node:module');
 let attempted=false;
 const deny=()=>{attempted=true;throw Error('P176_DEPRECIATION_PERIOD_GUARD_EARLY_FIXTURE_IMPORT');};
 registerHooks({resolve(specifier,context,next){
  if(/^@electric-sql\\/pglite(?:\\/|$)/.test(specifier))return deny();
  const result=next(specifier,context),url=result.url.replaceAll('\\\\','/');
  if(/\\/scripts\\/fixtures\\/|\\/node_modules\\/@electric-sql\\/pglite\\//.test(url))return deny();
  return result;
 }});
 process.on('exit',()=>{if(attempted){process.stderr.write('P176_DEPRECIATION_PERIOD_GUARD_EARLY_FIXTURE_IMPORT\\n');process.exitCode=88;}});
`);

function sandbox(run){
 assert.equal(fs.realpathSync(root),root);
 if(!fs.existsSync(base))fs.mkdirSync(base);
 assert.equal(fs.realpathSync(base),base);
 assert.ok(!fs.lstatSync(base).isSymbolicLink());
 const directory=fs.realpathSync(fs.mkdtempSync(path.join(base,'depreciation-period-entry-guard-')));
 assert.equal(path.dirname(directory),base);
 assert.deepEqual(fs.readdirSync(directory),[]);
 const envFile=path.join(directory,'.env');
 const envContent='P176_GUARD_ENV_FILE='+canary+'\n';
 fs.writeFileSync(envFile,envContent,{flag:'wx'});
 const env={};
 for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 Object.assign(env,{
  NODE_ENV:'test',SUPABASE_URL:'https://'+fakeHost,SUPABASE_DB_HOST:fakeHost,
  SUPABASE_DB_PASSWORD:canary,SUPABASE_DB_USER:'postgres.synthetic',
  SUPABASE_SERVICE_ROLE_KEY:canary,PGPASSWORD:canary,PGHOST:fakeHost,
  DATABASE_URL:'postgresql://synthetic:'+canary+'@'+fakeHost+'/synthetic',
  ERP_TEST_PASSWORD:canary,SMTP_HOST:fakeHost,SMTP_PASSWORD:canary
 });
 try{return run({directory,env});}
 finally{
  assert.equal(fs.realpathSync(directory),directory);
  assert.equal(path.dirname(directory),base);
  assert.ok(path.basename(directory).startsWith('depreciation-period-entry-guard-'));
  assert.ok(!fs.lstatSync(directory).isSymbolicLink());
  assert.ok(fs.lstatSync(envFile).isFile()&&!fs.lstatSync(envFile).isSymbolicLink());
  assert.equal(fs.realpathSync(envFile),envFile);
  assert.equal(fs.readFileSync(envFile,'utf8'),envContent);
  assert.deepEqual(fs.readdirSync(directory),['.env']);
  fs.unlinkSync(envFile);fs.rmdirSync(directory);
 }
}

function child(ctx,args,timeout=15000){
 const result=spawnSync(process.execPath,args,{
  cwd:ctx.directory,env:ctx.env,shell:false,windowsHide:true,encoding:'utf8',timeout,
  maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']
 });
 assert.equal(result.error,undefined);
 assert.equal(result.signal,null);
 assert.equal((result.stdout+result.stderr).includes(canary),false);
 assert.equal((result.stdout+result.stderr).includes(fakeHost),false);
 return result;
}
function assertFunctionalFreeze(){assert.ok(Number.isInteger(expectedFunctionalTests)&&expectedFunctionalTests>0,'Await the engine functional freeze before running this entrypoint');}
function cleanExit(result){
 assert.equal(result.status,0,result.stderr+'\n'+result.stdout);
 assert.equal(result.stderr,'');
 assert.doesNotMatch(result.stdout,/OPERATOR_GUARD_FORBIDDEN|P176_DEPRECIATION_PERIOD_GUARD_FORBIDDEN|P176_ASSET_BLOCKED|# skipped [1-9]/);
 // Pin the functional suite count when the implementation is frozen. These are
 // repetitions of that suite, never additional unique business test cases.
 for(const label of['tests','pass']){
  const summary=result.stdout.match(new RegExp('^# '+label+' (\\d+)\\s*$','m'));
  assert.equal(Number(summary?.[1]),expectedFunctionalTests,'Pinned '+label+' count');
 }
 assert.match(result.stdout,/# fail 0\r?\n/);
 assert.match(result.stdout,/# cancelled 0\r?\n/);
 assert.match(result.stdout,/# skipped 0\r?\n/);
 assert.match(result.stdout,/# todo 0\r?\n/);
}

test('depreciation period assignment rejects all destination, credential and apply arguments before fixture startup',()=>sandbox(ctx=>{
 const cases=[
  ['--apply'],['--apply=true'],['--help','--apply'],['--dry-run'],['--test'],['--local'],
  ['--database-url','postgresql://'+fakeHost+'/synthetic'],['--project-ref='+canary],
  ['--host='+fakeHost],['--password',canary],['--service-role-key='+canary],
  ['--env-file','.env'],['--target='+fakeHost],['unexpected'],['--','--apply']
 ];
 for(const args of cases){
  // The native -- boundary keeps Node-looking options inside the entrypoint.
  const result=child(ctx,['--import',argumentPreloader,'--',entry,...args]);
  assert.equal(result.status,2,result.stderr+'\n'+result.stdout);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr,'Isolated depreciation period assignment tests accept no arguments.\n');
 }
}));

test('depreciation period assignment runs actual isolated SQL from a foreign CWD under all live-I/O barriers',{timeout:180000},()=>sandbox(ctx=>{
 assertFunctionalFreeze();
 cleanExit(child(ctx,['--import',capabilityPreloader,'--test-reporter=tap','--',entry],150000));
}));

test('depreciation period assignment also works through the explicit Node test runner with env and credential canaries',{timeout:180000},()=>sandbox(ctx=>{
 // Node starts its own test child before entrypoint code runs. Its launch is
 // intentionally outside the operator's process barrier; the entrypoint then
 // installs its unchanged sticky isolation runtime inside that child.
 assertFunctionalFreeze();
 cleanExit(child(ctx,['--import',sharedPreloader,'--test-reporter=tap','--test','--',entry],150000));
}));

test('caught database, credential, environment-file and network attempts remain fatal',()=>sandbox(ctx=>{
 for(const probe of[
  "await import('pg')",
  "void process.env.SUPABASE_DB_PASSWORD",
  "process.loadEnvFile('.env')",
  "await(await import('node:fs/promises')).readFile('.env')",
  "await fetch('https://example.invalid')"
 ]){
  const result=child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);
  assert.equal(result.status,86,result.stderr);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/OPERATOR_GUARD_FORBIDDEN:/);
 }
}));

test('caught process, worker, mail and browser import attempts remain fatal',()=>sandbox(ctx=>{
 for(const probe of[
  "await import('node:child_process')",
  "await import('node:worker_threads')",
  "await import('nodemailer')",
  "await import('playwright')"
 ]){
  const result=child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);
  assert.equal(result.status,87,result.stderr);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/P176_DEPRECIATION_PERIOD_GUARD_FORBIDDEN_CAPABILITY/);
 }
}));

test('caught fixture or PGlite imports are fatal in the argument-validation stage',()=>sandbox(ctx=>{
 for(const probe of[
  "await import('@electric-sql/pglite')",
  'await import('+JSON.stringify(new URL('./fixtures/isolated-fixed-asset-operator-runtime.mjs',import.meta.url).href)+')'
 ]){
  const result=child(ctx,['--import',argumentPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);
  assert.equal(result.status,88,result.stderr);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/P176_DEPRECIATION_PERIOD_GUARD_EARLY_FIXTURE_IMPORT/);
 }
}));

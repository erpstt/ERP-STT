import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
import {parseProductionLoadArguments,prepareProductionLoadEnvironment,productionLoadPreview} from './lib/production-load-options.mjs';
import {runProductionLoadCli} from './production-120-session-load.mjs';

assertIsolatedTestArgs();
const ref='abcdefghijklmnopqrst',base='https://load.example.invalid',host='aws-0-us-east-1.pooler.supabase.com';
const confirmation=['--confirm-production-load','--base-url='+base,'--confirm-base-url='+base,'--project-ref='+ref,'--confirm-project-ref='+ref,
  '--database-host='+host,'--confirm-database-host='+host,'--technical-email=load@example.invalid'];
const canary='P176-SYNTHETIC-NEVER-PRINT';
const fakeEnvironment=()=>({SUPABASE_URL:`https://${ref}.supabase.co`,SUPABASE_ANON_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:'fake-service',SUPABASE_DB_PASSWORD:'fake-password'});
const replacing=(key,value)=>confirmation.map(arg=>arg.startsWith('--'+key+'=')?'--'+key+'='+value:arg);

test('default preview and help never read environment or load runtime',async()=>{
  for(const args of [[],['--dry-run'],['--help'],['-h']]){
    let imports=0;const out=[],err=[];
    const status=await runProductionLoadCli(args,new Proxy({},{get(){assert.fail('Environment read in preview');}}),{
      runtimeLoader(){imports++;assert.fail('Runtime imported in preview');},stdout:value=>out.push(value),stderr:value=>err.push(value)});
    assert.equal(status,0);assert.equal(imports,0);assert.deepEqual(err,[]);assert.equal(out.length,1);
    const preview=JSON.parse(out[0]);assert.equal(preview.loadsEnvironment,false);assert.equal(preview.opensConnections,false);
    assert.equal(preview.performsWorkload,false);assert.equal(preview.verifiesDatabaseTls,true);
    assert.match(preview.note,/interrupción/);
  }
});

test('CLI preview and malformed execution stay safe even with inherited fake secrets',()=>{
  const os=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP)$/i.test(key)));
  const env={...os,SUPABASE_URL:canary,SUPABASE_SERVICE_ROLE_KEY:canary,SUPABASE_DB_PASSWORD:canary,PGPASSWORD:canary,SMTP_PASSWORD:canary};
  for(const args of [[],['--dry-run'],['--help'],['-h'],['--confirm-production-load'],['--confirm-production-load=true'],['--apply'],
    ['--help','--confirm-production-load'],['--dry-run','--base-url='+canary],['--base-url='+canary],['--password='+canary],
    ['--unknown='+canary],['--sessions=0'],['--help','--help'],['private.env']]){
    const result=spawnSync(process.execPath,['--import',new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href,
      fileURLToPath(new URL('./production-120-session-load.mjs',import.meta.url)),...args],{
      cwd:fileURLToPath(new URL('./fixtures/',import.meta.url)),env,encoding:'utf8',windowsHide:true,timeout:7000,maxBuffer:32768});
    assert.ifError(result.error);assert.equal(result.signal,null);assert.ok([0,2].includes(result.status),result.stderr);
    assert.doesNotMatch(result.stdout+result.stderr,/OPERATOR_GUARD_FORBIDDEN:/);assert.ok(!(result.stdout+result.stderr).includes(canary));
    const valid=args.length===0||(args.length===1&&['--help','-h','--dry-run'].includes(args[0]));
    assert.equal(result.status,valid?0:2);assert.equal(valid?result.stderr:result.stdout,'');
  }
});

test('importing either the CLI or deferred workload never starts PG, environment loading or a request',()=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP)$/i.test(key)));
  for(const path of ['./production-120-session-load.mjs','./lib/production-session-load-runtime.mjs']){
    const result=spawnSync(process.execPath,['--import',new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href,
      '--input-type=module','--eval','await import('+JSON.stringify(new URL(path,import.meta.url).href)+');'],{
      cwd:fileURLToPath(new URL('./fixtures/',import.meta.url)),env,encoding:'utf8',windowsHide:true,timeout:7000,maxBuffer:32768});
    assert.ifError(result.error);assert.equal(result.signal,null);assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout,'');assert.equal(result.stderr,'');
  }
});

test('explicit target and workload validation rejects ambiguous or conflicting input before any environment read',()=>{
  const invalid=[
    confirmation.slice(1),confirmation.filter(arg=>!arg.startsWith('--confirm-project-ref=')),[...confirmation,'--sessions=2','--sessions=3'],
    replacing('confirm-base-url','https://other.example.invalid'),replacing('base-url','http://load.example.invalid'),
    replacing('base-url','https://user:password@load.example.invalid'),replacing('base-url',base+'/private'),
    replacing('base-url',base+'?token='+canary),replacing('base-url',base+'#'+canary),
    replacing('confirm-project-ref','zyxwvutsrqponmlkjihgf'),replacing('project-ref','../'+canary),
    replacing('database-host','attacker.example.invalid'),replacing('confirm-database-host','other.pooler.supabase.com'),
    replacing('technical-email','real@example.com'),replacing('technical-email','load@example.invalid.attacker.test'),
    [...confirmation,'--sessions=151'],[...confirmation,'--duration-seconds=29'],[...confirmation,'--timeout-ms=1e4'],
    [...confirmation,'--login-rate=0'],[...confirmation,'--think-time-ms=-1'],[...confirmation,'--output=report.txt'],
    [...confirmation,'--dry-run'],[...confirmation,'--project-ref='+ref],['--help=true'],['--dry-run='],['--sessions'],['--confirm-production-load='+canary]
  ];
  for(const args of invalid)assert.throws(()=>parseProductionLoadArguments(args),error=>/^[A-Z_]+$/.test(error.code)&&!error.message.includes(canary));
});

test('valid targets canonicalize HTTPS or explicit loopback, preserve workload bounds, and bind confirmation',()=>{
  const defaults=parseProductionLoadArguments(confirmation);assert.equal(defaults.mode,'execute');assert.equal(defaults.baseUrl,base);assert.equal(defaults.sessionCount,120);
  assert.equal(defaults.durationSeconds,300);assert.equal(defaults.explicitTechnicalEmail,'load@example.invalid');assert.ok(Object.isFrozen(defaults));
  for(const url of ['http://localhost:3000','http://127.0.0.1:3000','http://[::1]:3000']){
    const args=replacing('base-url',url).map(arg=>arg.startsWith('--confirm-base-url=')?'--confirm-base-url='+url:arg);
    assert.equal(parseProductionLoadArguments(args).baseUrl,url);
  }
  const bounds=parseProductionLoadArguments([...confirmation,'--sessions=2','--duration-seconds=30','--login-rate=10','--login-interval-ms=200','--think-time-ms=30000','--timeout-ms=60000']);
  assert.equal(bounds.sessionCount,2);assert.equal(bounds.durationSeconds,30);assert.equal(bounds.loginRate,10);assert.equal(bounds.loginIntervalMs,200);
  assert.equal(bounds.thinkTimeMs,30000);assert.equal(bounds.timeoutMs,60000);
  assert.throws(()=>prepareProductionLoadEnvironment({...defaults},fakeEnvironment()),{code:'EXECUTION_CONFIRMATION_REQUIRED'});
});

test('environment cannot silently replace targets; mismatch is checked before secrets',()=>{
  const plan=parseProductionLoadArguments(confirmation);
  for(const changes of [{SUPABASE_URL:'https://wrong.supabase.co'},{SUPABASE_DB_HOST:'other.example.invalid'},{SUPABASE_DB_USER:'postgres.wrong'},
    {SUPABASE_DB_NAME:'other'},{GENTIA_APP_URL:'https://other.example.invalid'},{GENTIA_LOAD_BASE_URL:'https://other.example.invalid'},
    {LOAD_TEST_EMAIL:'other@example.invalid'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{SUPABASE_DB_PORT:'80'},{SUPABASE_DB_CA:'invalid'}]){
    const environment=new Proxy({...fakeEnvironment(),...changes},{get(target,key){
      if(['SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_PASSWORD','PGPASSWORD'].includes(key))assert.fail('Secret read before target rejection');
      return target[key];
    }});
    assert.throws(()=>prepareProductionLoadEnvironment(plan,environment));
  }
});

test('execution configuration verifies TLS and uses exact confirmed project for direct and pooler connections',()=>{
  for(const databaseHost of [host,`db.${ref}.supabase.co`]){
    const args=confirmation.map(arg=>arg.startsWith('--database-host=')?'--database-host='+databaseHost:arg.startsWith('--confirm-database-host=')?'--confirm-database-host='+databaseHost:arg);
    const options=parseProductionLoadArguments(args),environment=fakeEnvironment();
    const prepared=prepareProductionLoadEnvironment(options,environment),database=prepared.databaseOptions;
    assert.equal(database.host,databaseHost);assert.equal(database.ssl.rejectUnauthorized,true);assert.equal(database.database,'postgres');
    assert.equal(database.user,databaseHost===host?'postgres.'+ref:'postgres');assert.equal(database.port,databaseHost===host?6543:5432);
    assert.equal(database.password,'fake-password');assert.equal(database.connectionTimeoutMillis,10000);assert.equal(database.statement_timeout,60000);
    assert.equal(prepared.supabaseUrl,`https://${ref}.supabase.co`);
    const ca='-----BEGIN CERTIFICATE-----\nSYNTHETIC\n-----END CERTIFICATE-----';
    const withCa=prepareProductionLoadEnvironment(options,{...environment,SUPABASE_DB_CA:ca});assert.deepEqual(withCa.databaseOptions.ssl,{rejectUnauthorized:true,ca});
    delete environment.SUPABASE_DB_PASSWORD;environment.PGPASSWORD='fake-fallback';assert.equal(prepareProductionLoadEnvironment(options,environment).databaseOptions.password,'fake-fallback');
  }
});

test('only complete validated execution imports runtime, and failures never reflect credentials or arbitrary exception text',async()=>{
  let imported=0,called=0;const out=[],err=[];
  const runtimeLoader=async()=>{imported++;return{runProductionSessionLoad:async config=>{called++;assert.equal(config.databaseOptions.ssl.rejectUnauthorized,true);throw Error(canary);}};};
  const options={runtimeLoader,stdout:value=>out.push(value),stderr:value=>err.push(value)};
  assert.equal(await runProductionLoadCli(confirmation,{...fakeEnvironment(),SUPABASE_URL:'https://wrong.supabase.co'},options),2);
  assert.equal(imported,0);assert.equal(called,0);assert.equal(JSON.parse(err.pop()).executionStarted,false);
  assert.equal(await runProductionLoadCli(confirmation,fakeEnvironment(),options),2);assert.equal(imported,1);assert.equal(called,1);
  const failure=JSON.parse(err.pop());assert.equal(failure.code,'LOAD_FAILED');assert.equal(failure.executionStarted,true);
  assert.equal(JSON.stringify(failure).includes(canary),false);assert.deepEqual(out,[]);
  const result=await runProductionLoadCli(confirmation,fakeEnvironment(),{...options,runtimeLoader:async()=>({runProductionSessionLoad:async()=>{}})});
  assert.equal(result,0);
});

test('preview declares execution impact without returning endpoints, identities or environment-derived configuration',()=>{
  const preview=productionLoadPreview();assert.equal(preview.mode,'preview');assert.equal(preview.requiresExplicitTarget,true);
  assert.equal(preview.verifiesDatabaseTls,true);assert.equal(preview.loadsEnvironment,false);
  for(const value of [base,ref,host,canary])assert.ok(!JSON.stringify(preview).includes(value));
});

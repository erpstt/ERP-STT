if(process.argv.length!==2){process.stderr.write('Financial consolidation plan guard tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test},fs,path,{spawnSync},{fileURLToPath}]=await Promise.all([
 import('node:assert/strict'),import('node:test'),import('node:fs'),import('node:path'),import('node:child_process'),import('node:url')
]);
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),base=path.join(root,'.local-tools');
const entry=fileURLToPath(new URL('./test-financial-consolidation.mjs',import.meta.url));
const planModule=new URL('./fixtures/financial-consolidation-offline-plan.mjs',import.meta.url).href;
const sharedPreloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const canary='P176-SYNTHETIC-FINANCIAL-CONSOLIDATION-PLAN-MUST-NOT-READ',fakeHost='p176-financial-consolidation-plan-never-connect.invalid';
const expectedInspections=[
 {id:'tables',status:'NOT_CHECKED',query:"select count(*)::int n from information_schema.tables where table_schema='public'and table_name in('consolidation_runs','consolidation_eliminations','consolidation_worksheet')",parameters:[],expected:{field:'n',comparison:'equals',value:3}},
 {id:'functions',status:'NOT_CHECKED',query:"select count(distinct proname)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and proname in('consolidation_options','consolidation_init','consolidation_translate','consolidation_process','consolidation_worksheet_data','consolidation_publish')",parameters:[],expected:{field:'n',comparison:'equals',value:6}},
 {id:'permissions',status:'NOT_CHECKED',query:"select count(*)::int n from permissions where code in('ACC_CONSOLIDATION_RUN','ACC_CONSOLIDATION_PUBLISH')",parameters:[],expected:{field:'n',comparison:'equals',value:2}}
];
const expectedPendingChecks=['hardGates','translation','cta','publishLock'].map(name=>({name,status:'NOT_CHECKED'}));
const capabilityPreloader='data:text/javascript,'+encodeURIComponent(`
 await import(${JSON.stringify(sharedPreloader)});
 const{registerHooks,syncBuiltinESMExports}=await import('node:module');
 const child=await import('node:child_process');let attempted=false;
 const deny=()=>{attempted=true;throw Error('P176_FINANCIAL_CONSOLIDATION_PLAN_FORBIDDEN_CAPABILITY');};
 for(const name of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child.default[name]=deny;
 if(typeof process.execve==='function')process.execve=deny;syncBuiltinESMExports();
 registerHooks({resolve(specifier,context,next){
  if(/^(?:node:)?(?:worker_threads|child_process)$|^(?:nodemailer|playwright(?:-core)?|puppeteer(?:-core)?|@playwright\\/test|@electric-sql\\/pglite)(?:\\/|$)/.test(specifier))return deny();
  const result=next(specifier,context);
  if(/\\/node_modules\\/(?:nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\\/|\\/node_modules\\/@(?:playwright|electric-sql\\/pglite)\\//.test(result.url.replaceAll('\\\\','/')))return deny();
  return result;
 }});
 process.on('exit',()=>{if(attempted){process.stderr.write('P176_FINANCIAL_CONSOLIDATION_PLAN_FORBIDDEN_CAPABILITY\\n');process.exitCode=87;}});
`);
const argumentPreloader='data:text/javascript,'+encodeURIComponent(`
 await import(${JSON.stringify(capabilityPreloader)});const{registerHooks}=await import('node:module');let attempted=false;
 const deny=()=>{attempted=true;throw Error('P176_FINANCIAL_CONSOLIDATION_PLAN_EARLY_PLAN_IMPORT');};
 registerHooks({resolve(specifier,context,next){
  if(/^@electric-sql\\/pglite(?:\\/|$)/.test(specifier))return deny();
  const result=next(specifier,context),url=result.url.replaceAll('\\\\','/');
  if(/\\/scripts\\/fixtures\\/|\\/node_modules\\/@electric-sql\\/pglite\\//.test(url))return deny();return result;
 }});
 process.on('exit',()=>{if(attempted){process.stderr.write('P176_FINANCIAL_CONSOLIDATION_PLAN_EARLY_PLAN_IMPORT\\n');process.exitCode=88;}});
`);
function sandbox(run){
 assert.equal(fs.realpathSync(root),root);if(!fs.existsSync(base))fs.mkdirSync(base);
 assert.equal(fs.realpathSync(base),base);assert.ok(!fs.lstatSync(base).isSymbolicLink());
 const directory=fs.realpathSync(fs.mkdtempSync(path.join(base,'financial-consolidation-plan-entry-guard-')));assert.equal(path.dirname(directory),base);assert.deepEqual(fs.readdirSync(directory),[]);
 const envFile=path.join(directory,'.env'),envContent='P176_GUARD_ENV_FILE='+canary+'\n';fs.writeFileSync(envFile,envContent,{flag:'wx'});
 const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 Object.assign(env,{NODE_ENV:'test',SUPABASE_URL:'https://'+fakeHost,SUPABASE_DB_HOST:fakeHost,SUPABASE_DB_PASSWORD:canary,SUPABASE_DB_USER:'postgres.synthetic',SUPABASE_SERVICE_ROLE_KEY:canary,PGPASSWORD:canary,PGHOST:fakeHost,DATABASE_URL:'postgresql://synthetic:'+canary+'@'+fakeHost+'/synthetic',ERP_TEST_PASSWORD:canary,SMTP_HOST:fakeHost,SMTP_PASSWORD:canary});
 try{return run({directory,env});}finally{
  assert.equal(fs.realpathSync(directory),directory);assert.equal(path.dirname(directory),base);assert.ok(path.basename(directory).startsWith('financial-consolidation-plan-entry-guard-'));assert.ok(!fs.lstatSync(directory).isSymbolicLink());
  assert.ok(fs.lstatSync(envFile).isFile()&&!fs.lstatSync(envFile).isSymbolicLink());assert.equal(fs.realpathSync(envFile),envFile);assert.equal(fs.readFileSync(envFile,'utf8'),envContent);assert.deepEqual(fs.readdirSync(directory),['.env']);fs.unlinkSync(envFile);fs.rmdirSync(directory);
 }
}
function child(ctx,args){
 // These direct children never load node:test or PGlite. Preserve their PID in
 // any failure evidence; there is no test-runner grandchild to abandon.
 const result=spawnSync(process.execPath,args,{cwd:ctx.directory,env:ctx.env,shell:false,windowsHide:true,encoding:'utf8',timeout:15000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});
 const state={pid:result.pid,status:result.status,signal:result.signal,error:result.error?.code};
 assert.equal(result.error,undefined,JSON.stringify(state));assert.equal(result.signal,null,JSON.stringify(state));
 assert.equal((result.stdout+result.stderr).includes(canary),false);assert.equal((result.stdout+result.stderr).includes(fakeHost),false);return result;
}
function jsonSuccess(result){assert.equal(result.status,0,result.stderr+'\n'+result.stdout);assert.equal(result.stderr,'');assert.equal(result.stdout.trim().split('\n').length,1);return JSON.parse(result.stdout);}
test('financial consolidation inspection rejects 15 apply target credential and unknown CLI forms before importing its plan',()=>sandbox(ctx=>{
 for(const args of[['--apply'],['--apply=true'],['--help','--apply'],['--dry-run'],['--test'],['--local'],['--database-url','postgresql://'+fakeHost+'/synthetic'],['--project-ref='+canary],['--host='+fakeHost],['--password',canary],['--service-role-key='+canary],['--env-file','.env'],['--target='+fakeHost],['unexpected'],['--','--apply']]){
  const result=child(ctx,['--import',argumentPreloader,'--',entry,...args]);assert.equal(result.status,2,result.stderr+'\n'+result.stdout);assert.equal(result.stdout,'');assert.equal(result.stderr,'Offline financial consolidation inspection accepts no arguments.\n');
 }
}));
test('direct CLI returns only three unobserved catalog checks and four pending financial checks',()=>sandbox(ctx=>{
 const plan=jsonSuccess(child(ctx,['--import',capabilityPreloader,'--',entry]));
 assert.deepEqual(Object.keys(plan).sort(),['schemaVersion','mode','code','status','entrypoint','loadsEnvironment','opensConnections','executesSql','installedSchemaChecked','financialAuthorizationChecked','inspections','pendingChecks','note'].sort());
 assert.equal(plan.schemaVersion,1);assert.equal(plan.mode,'offline-preview');assert.equal(plan.code,'FINANCIAL_CONSOLIDATION_INSPECTION_PLAN');assert.equal(plan.status,'NOT_EXECUTED');assert.equal(plan.entrypoint,'scripts/test-financial-consolidation.mjs');
 for(const key of['loadsEnvironment','opensConnections','executesSql','installedSchemaChecked','financialAuthorizationChecked'])assert.equal(plan[key],false);
 assert.deepEqual(plan.inspections,expectedInspections);assert.deepEqual(plan.pendingChecks,expectedPendingChecks);assert.match(plan.note,/no se consultó/);
 for(const key of['hardGates','translation','cta','publishLock'])assert.equal(Object.hasOwn(plan,key),false);
 assert.doesNotMatch(JSON.stringify(plan),/https?:\/\/|postgres(?:ql)?:\/\/|password|service_role|project_ref/);
}));
test('the pure metadata contract preserves exact SELECT expectations and independent nested output copies',()=>sandbox(ctx=>{
 const probe='const p=await import('+JSON.stringify(planModule)+');const first=p.createFinancialConsolidationInspectionPlan();first.inspections[0].expected.value=999;first.inspections.pop();first.pendingChecks[0].status="MUTATED";const second=p.createFinancialConsolidationInspectionPlan();process.stdout.write(JSON.stringify({frozen:Object.isFrozen(p.financialConsolidationCatalogInspections)&&p.financialConsolidationCatalogInspections.every(Object.isFrozen)&&Object.isFrozen(p.financialConsolidationPendingChecks),inspections:second.inspections,pendingChecks:second.pendingChecks})+"\\n");';
 const contract=jsonSuccess(child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval',probe]));assert.equal(contract.frozen,true);assert.deepEqual(contract.inspections,expectedInspections);assert.deepEqual(contract.pendingChecks,expectedPendingChecks);
}));
test('caught database credential environment-file and network probes remain fatal',()=>sandbox(ctx=>{
 for(const probe of["await import('pg')","void process.env.SUPABASE_DB_PASSWORD","process.loadEnvFile('.env')","await(await import('node:fs/promises')).readFile('.env')","await fetch('https://example.invalid')"]){const result=child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);assert.equal(result.status,86,result.stderr);assert.equal(result.stdout,'');assert.match(result.stderr,/OPERATOR_GUARD_FORBIDDEN:/);}
}));
test('caught process worker mail and browser capabilities stay fatal without any runtime import exception',()=>sandbox(ctx=>{
 for(const probe of["await import('node:child_process')","await import('node:worker_threads')","await import('nodemailer')","await import('playwright')"]){const result=child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);assert.equal(result.status,87,result.stderr);assert.equal(result.stdout,'');assert.match(result.stderr,/P176_FINANCIAL_CONSOLIDATION_PLAN_FORBIDDEN_CAPABILITY/);}
}));
test('caught plan fixture or PGlite imports are fatal at the argument-validation stage',()=>sandbox(ctx=>{
 for(const probe of["await import('@electric-sql/pglite')",'await import('+JSON.stringify(planModule)+')']){const result=child(ctx,['--import',argumentPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);assert.equal(result.status,88,result.stderr);assert.equal(result.stdout,'');assert.match(result.stderr,/P176_FINANCIAL_CONSOLIDATION_PLAN_EARLY_PLAN_IMPORT/);}
}));

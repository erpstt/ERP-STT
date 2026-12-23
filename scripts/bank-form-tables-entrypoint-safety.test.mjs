if(process.argv.length!==2){process.stderr.write('Bank form table guard tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test},fs,path,{spawnSync},{fileURLToPath}]=await Promise.all([
 import('node:assert/strict'),import('node:test'),import('node:fs'),import('node:path'),import('node:child_process'),import('node:url')
]);
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),base=path.join(root,'.local-tools');
const entry=fileURLToPath(new URL('./check-bank-form-tables.mjs',import.meta.url));
const planModule=new URL('./fixtures/check-bank-form-tables-offline-plan.mjs',import.meta.url).href;
const sharedPreloader=new URL('./fixtures/operator-no-live-io.mjs',import.meta.url).href;
const canary='P176-SYNTHETIC-BANK-FORM-TABLES-MUST-NOT-READ',fakeHost='p176-bank-form-tables-never-connect.invalid';
const expectedNames=[
 'department_subsidiaries','class_subsidiaries','financial_creditor_subsidiaries',
 'related_company_subsidiaries','entity_subsidiaries','customer_currencies',
 'supplier_currencies','chart_accounts','fiscal_periods','currencies','exchange_rates',
 'departments','cost_centers','classes','financial_creditors','related_companies',
 'customers','suppliers','employees'
];
const expectedQuery='select table_name from information_schema.tables where table_schema=$1 and table_name=any($2)';
const capabilityPreloader='data:text/javascript,'+encodeURIComponent(`
 await import(${JSON.stringify(sharedPreloader)});
 const{registerHooks,syncBuiltinESMExports}=await import('node:module');
 const child=await import('node:child_process');let attempted=false;
 const deny=()=>{attempted=true;throw Error('P176_BANK_FORM_TABLES_FORBIDDEN_CAPABILITY');};
 for(const name of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child.default[name]=deny;
 if(typeof process.execve==='function')process.execve=deny;syncBuiltinESMExports();
 registerHooks({resolve(specifier,context,next){
  if(/^(?:node:)?(?:worker_threads|child_process)$|^(?:nodemailer|playwright(?:-core)?|puppeteer(?:-core)?|@playwright\\/test|@electric-sql\\/pglite)(?:\\/|$)/.test(specifier))return deny();
  const result=next(specifier,context);
  if(/\\/node_modules\\/(?:nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\\/|\\/node_modules\\/@(?:playwright|electric-sql\\/pglite)\\//.test(result.url.replaceAll('\\\\','/')))return deny();
  return result;
 }});
 process.on('exit',()=>{if(attempted){process.stderr.write('P176_BANK_FORM_TABLES_FORBIDDEN_CAPABILITY\\n');process.exitCode=87;}});
`);
const argumentPreloader='data:text/javascript,'+encodeURIComponent(`
 await import(${JSON.stringify(capabilityPreloader)});const{registerHooks}=await import('node:module');let attempted=false;
 const deny=()=>{attempted=true;throw Error('P176_BANK_FORM_TABLES_EARLY_PLAN_IMPORT');};
 registerHooks({resolve(specifier,context,next){
  if(/^@electric-sql\\/pglite(?:\\/|$)/.test(specifier))return deny();
  const result=next(specifier,context),url=result.url.replaceAll('\\\\','/');
  if(/\\/scripts\\/fixtures\\/|\\/node_modules\\/@electric-sql\\/pglite\\//.test(url))return deny();return result;
 }});
 process.on('exit',()=>{if(attempted){process.stderr.write('P176_BANK_FORM_TABLES_EARLY_PLAN_IMPORT\\n');process.exitCode=88;}});
`);
function sandbox(run){
 assert.equal(fs.realpathSync(root),root);if(!fs.existsSync(base))fs.mkdirSync(base);
 assert.equal(fs.realpathSync(base),base);assert.ok(!fs.lstatSync(base).isSymbolicLink());
 const directory=fs.realpathSync(fs.mkdtempSync(path.join(base,'bank-form-tables-entry-guard-')));assert.equal(path.dirname(directory),base);assert.deepEqual(fs.readdirSync(directory),[]);
 const envFile=path.join(directory,'.env'),envContent='P176_GUARD_ENV_FILE='+canary+'\n';fs.writeFileSync(envFile,envContent,{flag:'wx'});
 const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 Object.assign(env,{NODE_ENV:'test',SUPABASE_URL:'https://'+fakeHost,SUPABASE_DB_HOST:fakeHost,SUPABASE_DB_PASSWORD:canary,SUPABASE_DB_USER:'postgres.synthetic',SUPABASE_SERVICE_ROLE_KEY:canary,PGPASSWORD:canary,PGHOST:fakeHost,DATABASE_URL:'postgresql://synthetic:'+canary+'@'+fakeHost+'/synthetic',ERP_TEST_PASSWORD:canary,SMTP_HOST:fakeHost,SMTP_PASSWORD:canary});
 try{return run({directory,env});}finally{
  assert.equal(fs.realpathSync(directory),directory);assert.equal(path.dirname(directory),base);assert.ok(path.basename(directory).startsWith('bank-form-tables-entry-guard-'));assert.ok(!fs.lstatSync(directory).isSymbolicLink());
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
test('bank form inspection rejects15apply target credential and unknown CLI forms before importing its plan',()=>sandbox(ctx=>{
 for(const args of[['--apply'],['--apply=true'],['--help','--apply'],['--dry-run'],['--test'],['--local'],['--database-url','postgresql://'+fakeHost+'/synthetic'],['--project-ref='+canary],['--host='+fakeHost],['--password',canary],['--service-role-key='+canary],['--env-file','.env'],['--target='+fakeHost],['unexpected'],['--','--apply']]){
  const result=child(ctx,['--import',argumentPreloader,'--',entry,...args]);assert.equal(result.status,2,result.stderr+'\n'+result.stdout);assert.equal(result.stdout,'');assert.equal(result.stderr,'Offline bank form table inspection accepts no arguments.\n');
 }
}));
test('direct offline CLI returns only a truthful nineteen-table catalog inspection plan under live-I/O barriers',()=>sandbox(ctx=>{
 const plan=jsonSuccess(child(ctx,['--import',capabilityPreloader,'--',entry]));
 assert.deepEqual(Object.keys(plan).sort(),['schemaVersion','mode','code','status','entrypoint','loadsEnvironment','opensConnections','executesSql','installedSchemaChecked','tableCount','tables','inspection','note'].sort());
 assert.equal(plan.schemaVersion,1);assert.equal(plan.mode,'offline-preview');assert.equal(plan.code,'BANK_FORM_TABLE_INSPECTION_PLAN');assert.equal(plan.status,'NOT_EXECUTED');assert.equal(plan.entrypoint,'scripts/check-bank-form-tables.mjs');
 for(const field of['loadsEnvironment','opensConnections','executesSql','installedSchemaChecked'])assert.equal(plan[field],false);
 assert.equal(plan.tableCount,19);assert.deepEqual(plan.tables,expectedNames.map(name=>({name,status:'NOT_CHECKED'})));
 assert.deepEqual(plan.inspection,{kind:'catalog-metadata-select',query:expectedQuery,parameters:['public',expectedNames]});assert.match(plan.note,/no se consultó/);
 assert.doesNotMatch(JSON.stringify(plan),/https?:\/\/|postgres(?:ql)?:\/\/|password|service_role|project_ref/);
}));
test('the data-only contract preserves the exact query and table order without sharing mutable output arrays',()=>sandbox(ctx=>{
 const probe='const p=await import('+JSON.stringify(planModule)+');const first=p.createBankFormTableInspectionPlan();first.tables.shift();first.inspection.parameters[1].length=0;const second=p.createBankFormTableInspectionPlan();process.stdout.write(JSON.stringify({names:p.bankFormTableNames,query:p.bankFormCatalogQuery,frozen:Object.isFrozen(p.bankFormTableNames),tableCount:second.tableCount,tables:second.tables,parameters:second.inspection.parameters})+"\\n");';
 const contract=jsonSuccess(child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval',probe]));
 assert.equal(contract.frozen,true);assert.deepEqual(contract.names,expectedNames);assert.equal(contract.query,expectedQuery);assert.equal(contract.tableCount,19);assert.deepEqual(contract.tables,expectedNames.map(name=>({name,status:'NOT_CHECKED'})));assert.deepEqual(contract.parameters,['public',expectedNames]);
}));
test('caught database credential environment-file and network probes remain fatal',()=>sandbox(ctx=>{
 for(const probe of["await import('pg')","void process.env.SUPABASE_DB_PASSWORD","process.loadEnvFile('.env')","await(await import('node:fs/promises')).readFile('.env')","await fetch('https://example.invalid')"]){const result=child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);assert.equal(result.status,86,result.stderr);assert.equal(result.stdout,'');assert.match(result.stderr,/OPERATOR_GUARD_FORBIDDEN:/);}
}));
test('caught process worker mail and browser capabilities stay fatal without any runtime import exception',()=>sandbox(ctx=>{
 for(const probe of["await import('node:child_process')","await import('node:worker_threads')","await import('nodemailer')","await import('playwright')"]){const result=child(ctx,['--import',capabilityPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);assert.equal(result.status,87,result.stderr);assert.equal(result.stdout,'');assert.match(result.stderr,/P176_BANK_FORM_TABLES_FORBIDDEN_CAPABILITY/);}
}));
test('caught plan fixture or PGlite imports are fatal at the argument-validation stage',()=>sandbox(ctx=>{
 for(const probe of["await import('@electric-sql/pglite')",'await import('+JSON.stringify(planModule)+')']){const result=child(ctx,['--import',argumentPreloader,'--input-type=module','--eval','try{'+probe+'}catch{}']);assert.equal(result.status,88,result.stderr);assert.equal(result.stdout,'');assert.match(result.stderr,/P176_BANK_FORM_TABLES_EARLY_PLAN_IMPORT/);}
}));

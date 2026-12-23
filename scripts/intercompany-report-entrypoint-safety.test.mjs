if(process.argv.length!==2){process.stderr.write('Isolated guard tests accept no arguments.\n');process.exit(2);}
const[{default:assert},{test},{spawnSync},fs,path,{fileURLToPath,pathToFileURL}]=await Promise.all([import('node:assert/strict'),import('node:test'),import('node:child_process'),import('node:fs'),import('node:path'),import('node:url')]);
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),base=path.join(root,'.local-tools'),preload=fileURLToPath(new URL('./fixtures/operator-no-live-io.mjs',import.meta.url));
for(const name of ['loan','commercial'])for(const args of [['--apply'],['--local'],['--database-url','postgresql://localhost/synthetic'],['--project-ref','synthetic-project'],['--env-file','./.env'],['--password','synthetic']])test(name+' entry rejects unsupported arguments before imports, credential access or IO: '+args[0],()=>{
 assert.equal(fs.realpathSync(root),root);if(!fs.existsSync(base))fs.mkdirSync(base);assert.equal(fs.realpathSync(base),base);assert.ok(!fs.lstatSync(base).isSymbolicLink());
 const directory=fs.realpathSync(fs.mkdtempSync(path.join(base,'intercompany-report-entry-guard-')));assert.equal(path.dirname(directory),base);assert.deepEqual(fs.readdirSync(directory),[]);
 try{
  const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP)$/i.test(key))env[key]=process.env[key];
  Object.assign(env,{NODE_ENV:'test',SUPABASE_URL:'synthetic',SUPABASE_DB_PASSWORD:'synthetic',PGHOST:'synthetic',DATABASE_URL:'synthetic',SMTP_HOST:'synthetic'});
  const entry=fileURLToPath(new URL('./intercompany-'+name+'-report-db.test.mjs',import.meta.url));
  // The Node option boundary prevents --env-file from being handled by native
  // startup before the script's own rejection and the credential tripwire.
  const child=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,'--',entry,...args],{cwd:directory,env,shell:false,windowsHide:true,encoding:'utf8',timeout:15000,maxBuffer:131072,stdio:['ignore','pipe','pipe']});
  assert.equal(child.error,undefined);assert.equal(child.signal,null);assert.equal(child.status,2);assert.equal(child.stderr,'Isolated intercompany report tests accept no arguments.\n');assert.equal(child.stdout,'');assert.doesNotMatch(child.stderr,/OPERATOR_GUARD_FORBIDDEN|synthetic|TAP version/);assert.deepEqual(fs.readdirSync(directory),[]);
 }finally{
  assert.equal(fs.realpathSync(directory),directory);assert.equal(path.dirname(directory),base);assert.ok(path.basename(directory).startsWith('intercompany-report-entry-guard-'));assert.ok(!fs.lstatSync(directory).isSymbolicLink());assert.deepEqual(fs.readdirSync(directory),[]);fs.rmdirSync(directory);
 }
});

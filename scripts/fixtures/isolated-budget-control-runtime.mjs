// Test-only in-memory PostgreSQL harness. Never import from ERP runtime code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {registerHooks,syncBuiltinESMExports} from 'node:module';
const root=path.resolve(fileURLToPath(new URL('../../',import.meta.url)));
const prefix='p176-budget-control-';
const osKey=/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i;
const environmentPath=value=>/(?:^|\/)\.env(?:\.[^/]*)?$/i.test(String(value instanceof URL?fileURLToPath(value):value).replaceAll('\\','/'));
export async function isolatedBudgetControlRuntime(){
 assert.equal(await fsp.realpath(root),root);
 const base=path.join(root,'.local-tools');
 try{const info=await fsp.lstat(base);assert.ok(info.isDirectory()&&!info.isSymbolicLink());}
 catch(error){if(error.code!=='ENOENT')throw error;await fsp.mkdir(base);}
 assert.equal(await fsp.realpath(base),base);
 const directory=await fsp.realpath(await fsp.mkdtemp(path.join(base,prefix)));
 assert.equal(path.dirname(directory),base);assert.deepEqual(await fsp.readdir(directory),[]);
 const originalCwd=process.cwd(),attempts=new Set();let db,closed=false;
 const cleanDirectory=async()=>{
  process.chdir(originalCwd);
  assert.equal(await fsp.realpath(root),root);assert.equal(await fsp.realpath(base),base);
  const info=await fsp.lstat(directory);
  assert.ok(info.isDirectory()&&!info.isSymbolicLink());assert.equal(await fsp.realpath(directory),directory);
  assert.equal(path.dirname(directory),base);assert.ok(path.basename(directory).startsWith(prefix));
  assert.deepEqual(await fsp.readdir(directory),[]);await fsp.rmdir(directory);
 };
 try{
  const env={};for(const key of Object.keys(process.env))if(osKey.test(key))env[key]=process.env[key];
  if(process.env.NODE_TEST_CONTEXT==='child-v8')env.NODE_TEST_CONTEXT='child-v8';
  process.env={...env,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false'};
  process.chdir(directory);
  const deny=kind=>{attempts.add(kind);process.stderr.write('P176_BUDGET_BLOCKED:'+kind+'\n');throw Object.assign(Error('P176_BUDGET_FORBIDDEN_IO'),{code:'P176_BUDGET_FORBIDDEN_IO'});};
  process.loadEnvFile=()=>deny('environment-file');
  for(const name of ['readFile','readFileSync','open','openSync','createReadStream']){
   const original=fs[name];fs[name]=function(value,...args){if(environmentPath(value))return deny('environment-file');return original.call(this,value,...args);};
  }
  for(const name of ['readFile','open']){
   const original=fsp[name];fsp[name]=function(value,...args){if(environmentPath(value))return deny('environment-file');return original.call(this,value,...args);};
  }
  net.Socket.prototype.connect=()=>deny('network');net.Server.prototype.listen=()=>deny('network');
  for(const name of ['connect','createConnection','createServer'])net[name]=()=>deny('network');
  tls.connect=()=>deny('network');for(const owner of [http,https])for(const name of ['get','request'])owner[name]=()=>deny('network');
  for(const owner of [dns,dns.promises]){
   for(const name of Object.getOwnPropertyNames(owner))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof owner[name]==='function')owner[name]=()=>deny('dns');
   const Resolver=owner.Resolver;for(const name of Object.getOwnPropertyNames(Resolver.prototype))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof Resolver.prototype[name]==='function')Resolver.prototype[name]=()=>deny('dns');
   owner.Resolver=class{constructor(){deny('dns');}};
  }
  for(const name of ['connect','send'])dgram.Socket.prototype[name]=()=>deny('network');
  for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])childProcess[name]=()=>deny('child-process');
  if(typeof process.execve==='function')process.execve=()=>deny('child-process');
  globalThis.fetch=()=>deny('fetch');globalThis.WebSocket=class{constructor(){deny('browser');}};
  syncBuiltinESMExports();
  registerHooks({resolve(specifier,context,next){
   if(/^(?:pg|postgres|dotenv|nodemailer)(?:\/|$)|^@supabase\//.test(specifier))return deny('database-mail-env-import');
   if(/^(?:node:)?worker_threads$|^(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)(?:\/|$)/.test(specifier))return deny('browser-worker-import');
   const result=next(specifier,context),url=result.url.replaceAll('\\','/');
   if(/\/node_modules\/(?:pg|postgres|dotenv|nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\/|\/node_modules\/@(?:supabase|playwright)\//.test(url))return deny('database-mail-env-import');
   return result;
  }});
  process.on('exit',()=>{if(attempts.size){process.stderr.write('P176_BUDGET_BLOCKED:forbidden-io\n');process.exitCode=86;}});
  return {
   directory,
   async createDatabase(){
    assert.equal(db,undefined,'One owned in-memory database per harness');
    const {PGlite}=await import('@electric-sql/pglite');
    const {setupBudgetSecurity}=await import('./setup-budget-security.mjs');
    db=new PGlite(); // Omitted dataDir explicitly means an in-memory database.
    await setupBudgetSecurity(db);
    // Preserve the repository's protected financial engines; install only the
    // later reviewed invoice wrapper delta, never historical data blocks.
    const migration=new URL('../../supabase/migrations/20261105170823_defer_supplier_invoice_row_gl_sync.sql',import.meta.url);
    const full=fileURLToPath(migration),item=await fsp.lstat(full);assert.ok(item.isFile()&&!item.isSymbolicLink());assert.equal(await fsp.realpath(full),full);
    await db.exec('begin');
    try{await db.exec(await fsp.readFile(migration,'utf8'));await db.exec('commit');}
    catch(error){await db.exec('rollback');throw error;}
    return db;
   },
   assertClean(){assert.equal(attempts.size,0);},
   async close(){
    if(closed)return;closed=true;
    try{if(db)await db.close();}finally{await cleanDirectory();}
    assert.equal(attempts.size,0,'Caught forbidden IO cannot be hidden');
   }
  };
 }catch(error){try{if(db)await db.close();}finally{await cleanDirectory();}throw error;}
}

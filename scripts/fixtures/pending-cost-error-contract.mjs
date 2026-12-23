// Test-only contract and memory-only PostgreSQL boundary; never import in ERP code.
import assert from 'node:assert/strict';
import fs from 'node:fs';import fsp from 'node:fs/promises';import path from 'node:path';
import net from 'node:net';import tls from 'node:tls';import dns from 'node:dns';import dgram from 'node:dgram';import http from 'node:http';import https from 'node:https';import child from 'node:child_process';import worker from 'node:worker_threads';
import{syncBuiltinESMExports,registerHooks}from'node:module';import{fileURLToPath}from'node:url';

export const validationMessages=[
 'El monto supera el saldo disponible.',
 'Revise las fechas del informe.',
 'Datos de reversión inválidos.',
 'Indique fecha, monto positivo con hasta seis decimales y motivo de al menos cinco caracteres.',
 'La fecha de reversión no puede preceder al asiento original.',
 'La fecha no puede preceder a una reversión ya registrada.'
];
export const conflictMessages=[
 'El asiento de origen no está equilibrado.',
 'El mayor de origen contiene importes inválidos.',
 'El asiento no tiene impacto en el mayor.',
 'El mayor del asiento de origen no está equilibrado.',
 'La solicitud de reversión cambió. Vuelva a consultar el saldo.',
 'La fecha de reversión requiere un período contable abierto.',
 'Revise la tasa histórica del asiento.',
 'La reversión no quedó equilibrada.'
];
export const validationFallback='Revise monto, fecha y saldo.';
export const conflictFallback='El costo pendiente cambió o no puede reversarse. Consulte nuevamente el informe.';
export const genericFailure='No fue posible procesar los costos pendientes.';

export async function isolatedPendingCostErrorDatabase(){
 const root=path.resolve(fileURLToPath(new URL('../../',import.meta.url))),base=path.join(root,'.local-tools');
 assert.equal(await fsp.realpath(root),root);
 try{const item=await fsp.lstat(base);assert.ok(item.isDirectory()&&!item.isSymbolicLink());}catch(error){if(error.code!=='ENOENT')throw error;await fsp.mkdir(base);}
 assert.equal(await fsp.realpath(base),base);
 const directory=await fsp.realpath(await fsp.mkdtemp(path.join(base,'m03-pending-cost-sql-'))),originalCwd=process.cwd(),attempts=new Set();let db,closed=false;
 assert.equal(path.dirname(directory),base);assert.deepEqual(await fsp.readdir(directory),[]);
 const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 if(process.env.NODE_TEST_CONTEXT==='child-v8')env.NODE_TEST_CONTEXT='child-v8';
 process.env={...env,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false',SUPABASE_URL:'http://127.0.0.1:9',SUPABASE_ANON_KEY:'fake-public'};
 process.chdir(directory);
 const deny=kind=>{attempts.add(kind);process.stderr.write('M03_PENDING_COST_BLOCKED:'+kind+'\n');throw Object.assign(Error('M03_PENDING_COST_FORBIDDEN_IO'),{code:'M03_PENDING_COST_FORBIDDEN_IO'});};
 const envFile=value=>/(?:^|\/)\.env(?:\.[^/]*)?$/i.test(String(value instanceof URL?fileURLToPath(value):value).replaceAll('\\','/'));
 process.loadEnvFile=()=>deny('environment-file');
 for(const name of['readFile','readFileSync','open','openSync','createReadStream']){const original=fs[name];fs[name]=function(value,...args){if(envFile(value))return deny('environment-file');return original.call(this,value,...args);};}
 const readFile=fsp.readFile,knownMigrations=new Set(['20261217001540_pending_cost_control.sql','20261217001919_pending_cost_reversal_service_dimensions.sql','20261217005720_opening_pending_cost_auxiliary.sql']);
 // Existing fixtures use exactly these three relative source paths. Resolve them
 // from the checkout while keeping CWD empty, without changing shared fixtures.
 fsp.readFile=function(value,...args){
  if(envFile(value))return deny('environment-file');
  if(typeof value==='string'&&value.startsWith('supabase/migrations/')){
   const name=value.slice('supabase/migrations/'.length);if(!knownMigrations.has(name))return deny('unexpected-sql-source');
   return readFile.call(this,new URL('../../supabase/migrations/'+name,import.meta.url),...args);
  }
  return readFile.call(this,value,...args);
 };
 const open=fsp.open;fsp.open=function(value,...args){if(envFile(value))return deny('environment-file');return open.call(this,value,...args);};
 net.Socket.prototype.connect=()=>deny('network');net.Server.prototype.listen=()=>deny('network');for(const name of['connect','createConnection','createServer'])net[name]=()=>deny('network');tls.connect=()=>deny('tls');
 for(const owner of[http,https])for(const name of['get','request'])owner[name]=()=>deny('network');
 for(const owner of[dns,dns.promises]){
  for(const name of Object.getOwnPropertyNames(owner))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof owner[name]==='function')owner[name]=()=>deny('dns');
  const Resolver=owner.Resolver;for(const name of Object.getOwnPropertyNames(Resolver.prototype))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof Resolver.prototype[name]==='function')Resolver.prototype[name]=()=>deny('dns');owner.Resolver=class{constructor(){deny('dns');}};
 }
 for(const name of['connect','send'])dgram.Socket.prototype[name]=()=>deny('datagram');for(const name of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child[name]=()=>deny('child-process');if(typeof process.execve==='function')process.execve=()=>deny('child-process');
 for(const name of['Worker','MessageChannel','BroadcastChannel'])if(name in worker)Object.defineProperty(worker,name,{configurable:false,writable:false,value:class{constructor(){deny('worker-construction');}}});
 globalThis.fetch=()=>deny('fetch');globalThis.WebSocket=class{constructor(){deny('websocket');}};syncBuiltinESMExports();
 registerHooks({resolve(specifier,context,next){if(/^(?:pg|postgres|dotenv|nodemailer)(?:\/|$)|^@supabase\/|^(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)(?:\/|$)/.test(specifier))return deny('database-env-browser-import');const result=next(specifier,context),url=result.url.replaceAll('\\','/');if(/\/node_modules\/(?:pg|postgres|dotenv|nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\/|\/node_modules\/@(?:supabase|playwright)\//.test(url))return deny('database-env-browser-import');return result;}});
 process.on('exit',()=>{if(attempts.size){process.stderr.write('M03_PENDING_COST_BLOCKED:forbidden-io\n');process.exitCode=86;}});
 async function clean(){
  process.chdir(originalCwd);assert.equal(await fsp.realpath(root),root);assert.equal(await fsp.realpath(base),base);assert.equal(await fsp.realpath(directory),directory);assert.ok(!(await fsp.lstat(directory)).isSymbolicLink());assert.equal(path.dirname(directory),base);assert.ok(path.basename(directory).startsWith('m03-pending-cost-sql-'));assert.deepEqual(await fsp.readdir(directory),[]);await fsp.rmdir(directory);
 }
 try{
  const{PGlite}=await import('@electric-sql/pglite'),{setupOpeningPendingCost}=await import('./setup-opening-pending-cost.mjs');db=new PGlite();
  // Real cost engines plus their dimensions/opening-source deltas. Identity and
  // the opening engine scaffolding remain the existing synthetic fixture scope.
  await setupOpeningPendingCost(db);
  return{db,directory,assertClean(){assert.equal(attempts.size,0);},async close(){if(closed)return;closed=true;try{await db.close();}finally{await clean();}assert.equal(attempts.size,0,'Caught forbidden I/O cannot be hidden');}};
 }catch(error){try{if(db)await db.close();}finally{await clean();}throw error;}
}

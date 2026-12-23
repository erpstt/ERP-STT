// Test-only contract and memory-only PostgreSQL boundary; never import in ERP code.
import assert from 'node:assert/strict';
import fs from 'node:fs';import fsp from 'node:fs/promises';import path from 'node:path';
import net from 'node:net';import tls from 'node:tls';import dns from 'node:dns';import dgram from 'node:dgram';import http from 'node:http';import https from 'node:https';import child from 'node:child_process';import worker from 'node:worker_threads';
import{syncBuiltinESMExports,registerHooks}from'node:module';import{fileURLToPath}from'node:url';

export async function isolatedRecoveryRequestDatabase(mode='sql'){
 assert.ok(['sql','module','http'].includes(mode));
 const root=path.resolve(fileURLToPath(new URL('../../',import.meta.url))),base=path.join(root,'.local-tools');
 assert.equal(await fsp.realpath(root),root);
 try{const item=await fsp.lstat(base);assert.ok(item.isDirectory()&&!item.isSymbolicLink());}catch(error){if(error.code!=='ENOENT')throw error;await fsp.mkdir(base);}
 assert.equal(await fsp.realpath(base),base);
 const prefix='m01-recovery-request-'+mode+'-',directory=await fsp.realpath(await fsp.mkdtemp(path.join(base,prefix))),originalCwd=process.cwd(),attempts=new Set(),ports=new Map(),replicas=[];let db,closed=false,listeners=0;
 const nativeSpawn=child.spawn;
 assert.equal(path.dirname(directory),base);assert.deepEqual(await fsp.readdir(directory),[]);
 const env={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=process.env[key];
 if(process.env.NODE_TEST_CONTEXT==='child-v8')env.NODE_TEST_CONTEXT='child-v8';
 process.env={...env,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false',SUPABASE_URL:'http://127.0.0.1:9',SUPABASE_ANON_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:'fake-service'};
 process.chdir(directory);
 const deny=kind=>{attempts.add(kind);process.stderr.write('M01_RECOVERY_REQUEST_BLOCKED:'+kind+'\n');throw Object.assign(Error('M01_RECOVERY_REQUEST_FORBIDDEN_IO'),{code:'M01_RECOVERY_REQUEST_FORBIDDEN_IO'});};
 const envFile=value=>/(?:^|\/)\.env(?:\.[^/]*)?$/i.test(String(value instanceof URL?fileURLToPath(value):value).replaceAll('\\','/'));
 process.loadEnvFile=()=>deny('environment-file');
 for(const name of['readFile','readFileSync','open','openSync','createReadStream']){const original=fs[name];fs[name]=function(value,...args){if(envFile(value))return deny('environment-file');return original.call(this,value,...args);};}
 const readFile=fsp.readFile;fsp.readFile=function(value,...args){if(envFile(value))return deny('environment-file');return readFile.call(this,value,...args);};
 const open=fsp.open;fsp.open=function(value,...args){if(envFile(value))return deny('environment-file');return open.call(this,value,...args);};
 if(mode==='http'){
  const connect=net.Socket.prototype.connect;net.Socket.prototype.connect=function(...args){const values=Array.isArray(args[0])?args[0]:args,options=values[0],host=typeof options==='object'?options.host??options.hostname:values[1],port=typeof options==='object'?options.port:options;if(host!=='127.0.0.1'||!ports.has(Number(port)))return deny('socket-target');return connect.apply(this,args);};
  const listen=net.Server.prototype.listen;net.Server.prototype.listen=function(...args){const options=args[0],port=typeof options==='object'?options.port:options,host=typeof options==='object'?options.host:args[1];if(Number(port)!==0||host!=='127.0.0.1'||++listeners>3)return deny('listener-target');return listen.apply(this,args);};
 }else{net.Socket.prototype.connect=()=>deny('network');net.Server.prototype.listen=()=>deny('network');for(const name of['connect','createConnection','createServer'])net[name]=()=>deny('network');}
 tls.connect=()=>deny('tls');for(const owner of mode==='http'?[https]:[http,https])for(const name of['get','request'])owner[name]=()=>deny('network');
 for(const owner of[dns,dns.promises]){
  for(const name of Object.getOwnPropertyNames(owner))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof owner[name]==='function')owner[name]=()=>deny('dns');
  const Resolver=owner.Resolver;for(const name of Object.getOwnPropertyNames(Resolver.prototype))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof Resolver.prototype[name]==='function')Resolver.prototype[name]=()=>deny('dns');owner.Resolver=class{constructor(){deny('dns');}};
 }
 if(mode==='http'){dns.lookup=(host,options,callback)=>{if(host!=='127.0.0.1')return deny('dns-lookup');const done=typeof options==='function'?options:callback;queueMicrotask(()=>options?.all?done(null,[{address:host,family:4}]):done(null,host,4));};dns.promises.lookup=async(host,options)=>{if(host!=='127.0.0.1')return deny('dns-lookup');return options?.all?[{address:host,family:4}]:{address:host,family:4};};}
 for(const name of['connect','send'])dgram.Socket.prototype[name]=()=>deny('datagram');for(const name of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child[name]=()=>deny('child-process');if(typeof process.execve==='function')process.execve=()=>deny('child-process');
 for(const name of['Worker','MessageChannel','BroadcastChannel'])if(name in worker)Object.defineProperty(worker,name,{configurable:false,writable:false,value:class{constructor(){deny('worker-construction');}}});
 globalThis.fetch=()=>deny('fetch');globalThis.WebSocket=class{constructor(){deny('websocket');}};syncBuiltinESMExports();
 registerHooks({resolve(specifier,context,next){if(/^(?:pg|postgres|dotenv|nodemailer)(?:\/|$)|^@supabase\/|^(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)(?:\/|$)/.test(specifier))return deny('database-env-browser-import');const result=next(specifier,context),url=result.url.replaceAll('\\','/');if(/\/node_modules\/(?:pg|postgres|dotenv|nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\/|\/node_modules\/@(?:supabase|playwright)\//.test(url))return deny('database-env-browser-import');return result;}});
 process.on('exit',()=>{if(attempts.size){process.stderr.write('M01_RECOVERY_REQUEST_BLOCKED:forbidden-io\n');process.exitCode=86;}});
 async function clean(){
  process.chdir(originalCwd);assert.equal(await fsp.realpath(root),root);assert.equal(await fsp.realpath(base),base);
  for(const item of[...replicas.map(replica=>replica.cwd),directory]){assert.equal(await fsp.realpath(item),item);assert.ok(!(await fsp.lstat(item)).isSymbolicLink());assert.equal(path.dirname(item),base);assert.ok(path.basename(item).startsWith(item===directory?prefix:'m01-recovery-http-'));assert.deepEqual(await fsp.readdir(item),[]);await fsp.rmdir(item);}
 }
 async function stopReplicas(){for(const{child:processChild}of replicas){if(processChild.exitCode!==null||processChild.signalCode!==null)continue;const done=new Promise(resolve=>processChild.once('exit',resolve));processChild.kill();await Promise.race([done,new Promise(resolve=>setTimeout(resolve,3000))]);if(processChild.exitCode===null&&processChild.signalCode===null){processChild.kill('SIGKILL');await done;}}}
 try{
  if(mode!=='module'){
  const{PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to anon,authenticated,service_role');
  const source=new URL('../../supabase/migrations/20261223111202_distributed_recovery_request_admission.sql',import.meta.url),sqlPath=fileURLToPath(source);assert.equal(await fsp.realpath(sqlPath),sqlPath);assert.ok(!(await fsp.lstat(sqlPath)).isSymbolicLink());
  await db.exec(await fsp.readFile(source,'utf8'));
  }
  return{db,directory,assertClean(){assert.equal(attempts.size,0);},registerPort(kind,port){assert.equal(mode,'http');assert.ok(['upstream','replica'].includes(kind));assert.ok(Number.isSafeInteger(port)&&port>0&&port<65536);assert.equal(ports.has(port),false);assert.ok([...ports.values()].filter(value=>value===kind).length<(kind==='upstream'?1:2));ports.set(port,kind);},async spawnReplica(port,upstreamPort,options={}){
   assert.ok(Object.keys(options).every(key=>key==='requestTimeoutMs'));if(Object.hasOwn(options,'requestTimeoutMs'))assert.equal(options.requestTimeoutMs,1000);
   assert.equal(mode,'http');assert.equal(ports.get(port),'replica');assert.equal(ports.get(upstreamPort),'upstream');assert.ok(replicas.length<2);const cwd=await fsp.realpath(await fsp.mkdtemp(path.join(base,'m01-recovery-http-')));assert.equal(path.dirname(cwd),base);assert.deepEqual(await fsp.readdir(cwd),[]);
   const childEnv={};for(const key of Object.keys(process.env))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))childEnv[key]=process.env[key];const origin='http://127.0.0.1:'+port;Object.assign(childEnv,{NODE_ENV:'test',SUPABASE_URL:'http://127.0.0.1:'+upstreamPort,SUPABASE_ANON_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:'fake-service',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false',TURNSTILE_ENABLED:'false',SESSION_REFRESH_ALLOW_LOCAL_HTTP:'true',PORT:String(port),GENTIA_APP_URL:origin,APP_BASE_URL:origin});
   if(options.requestTimeoutMs)childEnv.SUPABASE_REQUEST_TIMEOUT_MS=String(options.requestTimeoutMs);
   const processChild=nativeSpawn(process.execPath,['--import',new URL('./recovery-request-http-isolation.mjs',import.meta.url).href,path.join(root,'dist/server.js')],{cwd,env:childEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});const replica={child:processChild,cwd};replicas.push(replica);return replica;
  },stopReplicas,async close(){if(closed)return;closed=true;try{await stopReplicas();if(db)await db.close();}finally{await clean();}assert.equal(attempts.size,0,'Caught forbidden I/O cannot be hidden');}};
 }catch(error){try{if(db)await db.close();}finally{await clean();}throw error;}
}

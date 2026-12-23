// P183 test-only IO boundary. Never import from application code.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import workerThreads from 'node:worker_threads';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {registerHooks,syncBuiltinESMExports} from 'node:module';

const childFlag='P183_GLOBAL_FINANCIAL_MASTER_CHILD';
const inside=(parent,target)=>{const r=path.relative(parent,target);return r!==''&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const loopback=value=>{try{const u=new URL(value);return u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.port&&u.pathname==='/'&&!u.search&&!u.hash&&!u.username&&!u.password?u:null;}catch{return null;}};
export function installGlobalFinancialMasterIsolation({child=false}={}){
 const workspace=fs.realpathSync(fileURLToPath(new URL('../../',import.meta.url))),router=path.join(workspace,'dist','server.js'),attempts=new Set();
 let upstream=child?loopback(process.env.P183_UPSTREAM_ORIGIN):null,routerPort=child?Number(process.env.PORT):null;
 if(child&&(!upstream||process.env.SUPABASE_URL!==upstream.origin||process.env.DISABLE_BACKGROUND_JOBS!=='true'||process.env.SUPABASE_ANON_KEY!=='p91-synthetic-public-key'||Object.hasOwn(process.env,'NODE_TEST_CONTEXT')))throw Error('Invalid synthetic global-master child configuration.');
 const deny=kind=>{attempts.add(kind);process.stderr.write('P183_BLOCKED:'+kind+'\n');throw Object.assign(Error('P183_FORBIDDEN_IO'),{code:'P183_FORBIDDEN_IO'});};
 // Current Pino loads main-thread metadata and its transport class eagerly.
 // Permit those two exact module reads, while every worker/channel creation
 // still fails before native construction and cannot replace these guards.
 const workerMetadataParents=new Set(['pino/lib/tools.js','thread-stream/index.js'].map(file=>pathToFileURL(path.join(workspace,'node_modules',file)).href));
 for(const name of['Worker','MessageChannel'])Object.defineProperty(workerThreads,name,{configurable:false,writable:false,value:class{constructor(){deny('worker-construction');}}});
 const envPath=value=>/(?:^|\/)\.env(?:\.[^/]*)?$/i.test(String(value instanceof URL&&value.protocol==='file:'?fileURLToPath(value):value).replaceAll('\\','/'));
 process.loadEnvFile=child?()=>{throw Object.assign(Error('Environment files unavailable in empty fixture CWD.'),{code:'ENOENT'});}:()=>deny('environment-file');
 for(const name of['readFile','readFileSync','open','openSync','createReadStream']){const original=fs[name];fs[name]=function(value,...args){if(envPath(value))return deny('environment-file');return original.call(this,value,...args);};}
 for(const name of['readFile','open']){const original=fsp[name];fsp[name]=function(value,...args){if(envPath(value))return deny('environment-file');return original.call(this,value,...args);};}
 const tables=new Map([['account_group','group_id'],['banks','bank_id'],['payment_methods','payment_method_id'],['payment_terms','term_id']]);
 function validProviderRequest(url,init={}){
  if(url.username||url.password||url.hash)return false;
  if(!child)return url.origin==='http://127.0.0.1:9';
  if(url.origin!==upstream.origin)return false;
  const method=init.method??'GET';
  if(['/rest/v1/rpc/assert_request_access','/rest/v1/rpc/security_my_role_access'].includes(url.pathname))return method==='POST'&&!url.search;
  const id=tables.get(url.pathname.replace('/rest/v1/',''));if(!id||url.pathname!=='/rest/v1/'+url.pathname.replace('/rest/v1/',''))return false;
  const params=[...url.searchParams];
  if(method==='GET'){
   return params.length===4&&url.searchParams.get('select')==='*'&&url.searchParams.get('order')===id+'.asc'&&url.searchParams.get('limit')==='500'&&url.searchParams.get('offset')==='0';
  }
  if(method==='POST')return !url.search;
  return['PATCH','DELETE'].includes(method)&&params.length===1&&params[0][0]===id&&/^eq\.[1-9][0-9]*$/.test(params[0][1]);
 }
 const nativeFetch=globalThis.fetch;let mock;
 const boundary=async(input,init={})=>{
  let url;try{url=new URL(input instanceof Request?input.url:String(input));}catch{return deny('fetch-target');}
  if(!validProviderRequest(url,init))return deny('fetch-target');
  if(child)return nativeFetch(input,init);
  if(typeof mock!=='function')return deny('unmocked-parent-fetch');
  return mock(input,init);
 };
 Object.defineProperty(globalThis,'fetch',{configurable:false,get:()=>boundary,set:value=>{if(child)return deny('fetch-replacement');mock=value===boundary?undefined:value;}});
 const connect=net.Socket.prototype.connect;
 net.Socket.prototype.connect=function(...args){const a=Array.isArray(args[0])?args[0]:args,o=a[0],host=typeof o==='object'?o.host??o.hostname:a[1],port=typeof o==='object'?o.port:o;if(host!=='127.0.0.1'||Number(port)!==(child?Number(upstream.port):routerPort))return deny('socket-target');return connect.apply(this,args);};
 tls.connect=()=>deny('tls-target');
 const listen=net.Server.prototype.listen;
 net.Server.prototype.listen=function(...args){const o=args[0],port=typeof o==='object'?o.port:o,callback=args.find(v=>typeof v==='function');if(Number(port)!==(child?routerPort:0))return deny('listener-target');return listen.call(this,{port:Number(port),host:'127.0.0.1'},...(callback?[callback]:[]));};
 dns.lookup=(host,options,callback)=>{if(host!=='127.0.0.1')return deny('dns-lookup');const done=typeof options==='function'?options:callback;if(typeof done!=='function')return deny('dns-shape');queueMicrotask(()=>options?.all?done(null,[{address:host,family:4}]):done(null,host,4));};
 dns.promises.lookup=async(host,options)=>{if(host!=='127.0.0.1')return deny('dns-lookup');return options?.all?[{address:host,family:4}]:{address:host,family:4};};
 for(const owner of[dns,dns.promises]){for(const name of Object.getOwnPropertyNames(owner))if(/^resolve|^reverse$|^lookupService$/.test(name)&&typeof owner[name]==='function')owner[name]=()=>deny('dns-query');const Resolver=owner.Resolver;for(const name of Object.getOwnPropertyNames(Resolver.prototype))if(/^resolve|^reverse$|^lookupService$/.test(name)&&typeof Resolver.prototype[name]==='function')Resolver.prototype[name]=()=>deny('dns-query');owner.Resolver=class{constructor(){deny('dns-resolver');}};}
 for(const name of['connect','send'])dgram.Socket.prototype[name]=()=>deny('datagram');
 const spawn=childProcess.spawn;
 childProcess.spawn=function(file,args=[],options={}){
  if(child||file!==process.execPath||args.length!==3||args[0]!=='--import'||args[1]!==import.meta.url||path.resolve(args[2])!==router)return deny('child-process');
  const env=options.env??{},origin=loopback(env.P183_UPSTREAM_ORIGIN);
  if(!origin||!upstream||origin.origin!==upstream.origin||env.SUPABASE_URL!==upstream.origin||Number(env.PORT)!==routerPort||env[childFlag]!=='true'||env.DISABLE_BACKGROUND_JOBS!=='true'||env.SUPABASE_ANON_KEY!=='p91-synthetic-public-key')return deny('child-environment');
  const allowed=new Set(['SystemRoot','WINDIR','COMSPEC','PATHEXT','PATH','TEMP','TMP','PORT','NODE_ENV','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_PUBLISHABLE_KEY','DISABLE_BACKGROUND_JOBS','AUTH_REQUEST_ACCESS_CACHE_TTL_MS',childFlag,'P183_UPSTREAM_ORIGIN']);
  if(Object.keys(env).some(key=>!allowed.has(key)))return deny('child-environment');
  const cwd=fs.realpathSync(options.cwd),entry=fs.lstatSync(options.cwd);if(!entry.isDirectory()||entry.isSymbolicLink()||!inside(workspace,cwd)||!inside(path.join(workspace,'.local-tools'),cwd)||!path.basename(cwd).startsWith('p91-master-api-')||fs.readdirSync(cwd).length)return deny('child-cwd');
  return spawn.call(this,file,args,{...options,windowsHide:true});
 };
 for(const name of['spawnSync','exec','execSync','execFile','execFileSync','fork'])childProcess[name]=()=>deny('child-process');
 if(typeof process.execve==='function')process.execve=()=>deny('child-process');
 syncBuiltinESMExports();
 registerHooks({resolve(specifier,context,next){
  if(/^(?:node:)?worker_threads$/.test(specifier)){
   if(workerMetadataParents.has(context.parentURL))return next(specifier,context);
   const parent=context.parentURL??'',name=parent.includes('/node_modules/')?parent.split('/node_modules/').at(-1):'application';
   return deny('worker-import-'+name.toLowerCase().replace(/[^a-z]/g,'-'));
  }
  if(/^(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)(?:\/|$)/.test(specifier))return deny('browser-or-worker-import');
  if(/^(?:pg|postgres|dotenv)(?:\/|$)|^@supabase\//.test(specifier))return deny('database-or-env-import');
  const result=next(specifier,context),url=result.url.replaceAll('\\','/');
  if(/\/node_modules\/(?:pg|postgres|dotenv)\/|\/node_modules\/@supabase\//.test(url))return deny('database-or-env-import');
  if(/\/node_modules\/(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)\//.test(url))return deny('browser-or-worker-import');
  return result;
 }});
 process.on('exit',()=>{if(attempts.size){process.stderr.write('P183_BLOCKED:forbidden-io\n');process.exitCode=86;}});
 return{configureHttp(origin,port){const value=loopback(origin);if(child||!value||!Number.isInteger(port)||port<1||port>65535)deny('parent-configuration');upstream=value;routerPort=port;},assertClean(){if(attempts.size)throw Error('Forbidden IO attempted in isolated global-master test.');},deny};
}
if(process.env[childFlag]==='true')installGlobalFinancialMasterIsolation({child:true});

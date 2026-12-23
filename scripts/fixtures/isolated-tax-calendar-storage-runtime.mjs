// Isolated calendar service/Storage orchestration fixture. Never import in the ERP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import {registerHooks,syncBuiltinESMExports} from 'node:module';

const prefix='p176-tax-storage-';
const osKeys=['SystemRoot','WINDIR','COMSPEC','PATHEXT','PATH','Path','TEMP','TMP'];
export const syntheticStorageConfig=Object.freeze({
  SUPABASE_URL:'https://p176-calendar-storage.invalid',
  SUPABASE_ANON_KEY:'fake-public',
  SUPABASE_SERVICE_ROLE_KEY:'fake-service',
  DISABLE_BACKGROUND_JOBS:'true',
  EMAIL_NOTIFICATIONS_ENABLED:'false'
});
export const syntheticStorageAuthorization='Bearer fake-user';
export const syntheticStoragePdf=Buffer.from('%PDF-1.4\nP176 SYNTHETIC CALENDAR ATTACHMENT\n%%EOF');
export const syntheticEventId='f1760000-0000-4000-8000-000000000001';
export const syntheticOtherEventId='f1760000-0000-4000-8000-000000000002';
const inside=(parent,target)=>{const value=path.relative(parent,target);return value!==''&&value!=='..'&&!value.startsWith('..'+path.sep)&&!path.isAbsolute(value);};
const envFile=value=>/(?:^|\/)\.env(?:\.[^/]*)?$/i.test(String(value instanceof URL&&value.protocol==='file:'?fileURLToPath(value):value).replaceAll('\\','/'));
const defaultGrant=()=>({resourceKey:'tax:tax-calendar',canView:true,canCreate:true,canEdit:true,canDelete:true});

export async function isolatedTaxCalendarStorageRuntime(){
  const workspace=await fsp.realpath(fileURLToPath(new URL('../../',import.meta.url))),namedBase=path.join(workspace,'.local-tools');
  try{const entry=await fsp.lstat(namedBase);assert.ok(entry.isDirectory()&&!entry.isSymbolicLink());}catch(error){if(error.code!=='ENOENT')throw error;await fsp.mkdir(namedBase);}
  const base=await fsp.realpath(namedBase);assert.equal(base,namedBase);assert.ok(inside(workspace,base));
  const created=await fsp.mkdtemp(path.join(base,prefix)),directory=await fsp.realpath(created);
  assert.equal(directory,created);assert.ok(inside(base,directory));assert.deepEqual(await fsp.readdir(directory),[]);
  const originalCwd=process.cwd(),allowed={};
  for(const key of osKeys)if(process.env[key]!==undefined)allowed[key]=process.env[key];
  process.env={...allowed,...syntheticStorageConfig};process.chdir(directory);
  const attempts=new Set(),requests=[],objects=new Map(),events=new Map();
  let grants,permissions,subsidiaries,respond;
  const deny=kind=>{attempts.add(kind);process.stderr.write('P176_STORAGE_BLOCKED:'+kind+'\n');throw Object.assign(Error('P176_STORAGE_FORBIDDEN_IO'),{code:'P176_STORAGE_FORBIDDEN_IO'});};
  const cleanup=async()=>{
    process.chdir(originalCwd);
    assert.equal(await fsp.realpath(workspace),workspace);assert.equal(await fsp.realpath(namedBase),base);
    const entry=await fsp.lstat(directory);assert.ok(entry.isDirectory()&&!entry.isSymbolicLink());
    assert.equal(await fsp.realpath(directory),directory);assert.ok(inside(base,directory)&&path.basename(directory).startsWith(prefix));
    assert.deepEqual(await fsp.readdir(directory),[],'Only this owned empty fixture directory may be removed');await fsp.rmdir(directory);
  };
  try{
    process.loadEnvFile=()=>deny('environment-file');
    for(const name of ['readFile','readFileSync','open','openSync','createReadStream']){const original=fs[name];fs[name]=function(value,...args){if(envFile(value))return deny('environment-file');return original.call(this,value,...args);};}
    for(const name of ['readFile','open']){const original=fsp[name];fsp[name]=function(value,...args){if(envFile(value))return deny('environment-file');return original.call(this,value,...args);};}
    net.Socket.prototype.connect=()=>deny('network');net.Server.prototype.listen=()=>deny('network');
    for(const name of ['connect','createConnection'])net[name]=()=>deny('network');
    tls.connect=()=>deny('network');
    for(const owner of [dns,dns.promises]){
      for(const name of Object.getOwnPropertyNames(owner))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof owner[name]==='function')owner[name]=()=>deny('dns');
      const Resolver=owner.Resolver;
      for(const name of Object.getOwnPropertyNames(Resolver.prototype))if(/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name)&&typeof Resolver.prototype[name]==='function')Resolver.prototype[name]=()=>deny('dns');
      owner.Resolver=class{constructor(){deny('dns');}};
    }
    for(const owner of [http,https])for(const name of ['request','get'])owner[name]=()=>deny('network');
    for(const name of ['connect','send'])dgram.Socket.prototype[name]=()=>deny('network');
    for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])childProcess[name]=()=>deny('child-process');
    if(typeof process.execve==='function')process.execve=()=>deny('child-process');
    syncBuiltinESMExports();
    registerHooks({resolve(specifier,context,next){
      if(/^(?:node:)?worker_threads$|^(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)(?:\/|$)/.test(specifier))return deny('browser-or-worker-import');
      if(/^(?:pg|postgres|dotenv)(?:\/|$)|^@supabase\//.test(specifier))return deny('database-or-env-import');
      const result=next(specifier,context),url=result.url.replaceAll('\\','/');
      if(/\/node_modules\/(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)\//.test(url))return deny('browser-or-worker-import');
      if(/\/node_modules\/(?:pg|postgres|dotenv)\/|\/node_modules\/@supabase\//.test(url))return deny('database-or-env-import');
      return result;
    }});
    const nodemailer=(await import('nodemailer')).default;
    nodemailer.createTransport=()=>deny('mail-transport');
    function reset(){
      requests.length=0;objects.clear();events.clear();respond=undefined;
      grants=[defaultGrant()];permissions={view:true,file:true,manage:true};subsidiaries=[{id:1},{id:2}];
    }
    function response(body,status=200){return Response.json(body,{status});}
    globalThis.fetch=async(input,init={})=>{
      if(!(input instanceof URL)&&typeof input!=='string')return deny('fetch-shape');
      let request;
      try{
        const url=new URL(String(input)),headers=new Headers(init.headers),method=init.method??'GET';
        if(url.origin!==syntheticStorageConfig.SUPABASE_URL||url.username||url.password||url.hash||url.search)return deny('fetch-target');
        const isStorage=url.pathname.startsWith('/storage/v1/');
        if(isStorage){
          assert.equal(headers.get('apikey'),syntheticStorageConfig.SUPABASE_SERVICE_ROLE_KEY);
          assert.equal(headers.get('Authorization'),'Bearer '+syntheticStorageConfig.SUPABASE_SERVICE_ROLE_KEY);
          let kind,storagePath,body;
          if(url.pathname==='/storage/v1/object/tax-calendar'&&method==='DELETE'){
            kind='remove';body=JSON.parse(init.body);assert.deepEqual(Object.keys(body),['prefixes']);
            assert.ok(Array.isArray(body.prefixes)&&body.prefixes.length===1&&typeof body.prefixes[0]==='string');storagePath=body.prefixes[0];
          }else if(url.pathname.startsWith('/storage/v1/object/authenticated/tax-calendar/')&&method==='GET'){
            kind='download';storagePath=url.pathname.slice('/storage/v1/object/authenticated/tax-calendar/'.length).split('/').map(decodeURIComponent).join('/');
            assert.equal(init.body,undefined);
          }else if(url.pathname.startsWith('/storage/v1/object/tax-calendar/')&&method==='POST'){
            kind='upload';storagePath=url.pathname.slice('/storage/v1/object/tax-calendar/'.length).split('/').map(decodeURIComponent).join('/');
            assert.equal(headers.get('x-upsert'),'false');assert.ok(init.body instanceof Uint8Array);body=Buffer.from(init.body);
          }else return deny('storage-target');
          assert.ok(init.signal instanceof AbortSignal);
          request={kind,url,method,headers,storagePath,body};
        }else{
          if(method!=='POST'||!url.pathname.startsWith('/rest/v1/rpc/'))return deny('rpc-target');
          assert.equal(headers.get('apikey'),syntheticStorageConfig.SUPABASE_ANON_KEY);
          assert.equal(headers.get('Authorization'),syntheticStorageAuthorization);
          assert.equal(headers.get('Content-Type'),'application/json');
          const names={'/rest/v1/rpc/security_my_role_access':'access','/rest/v1/rpc/tax_calendar_manage':'calendar','/rest/v1/rpc/tax_calendar_document':'document','/rest/v1/rpc/tax_obligation_catalog_manage':'catalog'};
          const kind=names[url.pathname];if(!kind)return deny('rpc-target');
          const body=JSON.parse(init.body);
          assert.ok(!JSON.stringify(body).includes(syntheticStorageConfig.SUPABASE_SERVICE_ROLE_KEY));
          request={kind,url,method,headers,body,redirect:init.redirect};
        }
      }catch(error){if(error.code==='P176_STORAGE_FORBIDDEN_IO')throw error;return deny('request-contract');}
      requests.push(request);
      if(respond){const replacement=await respond(request);if(replacement!==undefined){assert.ok(replacement instanceof Response);return replacement;}}
      if(request.kind==='access')return response({isAdmin:false,grants});
      if(request.kind==='catalog')return response({taxTypes:[]});
      if(request.kind==='calendar'){
        const {p_action:action,p_payload:payload}=request.body;
        if(action==='options')return response({permissions,subsidiaries});
        if(action==='get')return events.has(payload.id)?response({event:{...events.get(payload.id)}}):response({code:'P0001',message:'Synthetic event unavailable'},404);
        if(action==='save'){
          const prior=events.get(payload.id),obsoleteStoragePath=prior?.file?.storagePath;
          events.set(payload.id,structuredClone(payload));return response({success:true,id:payload.id,...(obsoleteStoragePath?{obsoleteStoragePath}:{})});
        }
        if(action==='delete'){
          const event=events.get(payload.id);events.delete(payload.id);return response({success:true,obsoleteStoragePath:event?.file?.storagePath??''});
        }
        return deny('calendar-action');
      }
      if(request.kind==='document'){
        const event=events.get(request.body.p_event_id);
        return event?.file?response({storagePath:event.file.storagePath,fileName:event.file.name,mimeType:event.file.mimeType,fileSize:event.file.size}):response({message:'Synthetic document unavailable'},404);
      }
      if(request.kind==='upload'){
        if(objects.has(request.storagePath))return response({message:'Synthetic object exists'},409);
        objects.set(request.storagePath,Buffer.from(request.body));return response({success:true});
      }
      if(request.kind==='remove'){objects.delete(request.storagePath);return response({success:true});}
      if(request.kind==='download')return objects.has(request.storagePath)?new Response(Buffer.from(objects.get(request.storagePath)),{headers:{'Content-Length':String(objects.get(request.storagePath).length)}}):response({message:'Synthetic object missing'},404);
      return deny('missing-collaborator');
    };
    process.on('exit',()=>{if(attempts.size){process.stderr.write('P176_STORAGE_BLOCKED:forbidden-io\n');process.exitCode=86;}});
    reset();
    return{
      directory,requests,objects,events,reset,
      configure(value={}){if(value.grants!==undefined)grants=value.grants;if(value.permissions!==undefined)permissions=value.permissions;if(value.subsidiaries!==undefined)subsidiaries=value.subsidiaries;if(value.respond!==undefined){assert.equal(typeof value.respond,'function');respond=value.respond;}},
      assertClean(){assert.equal(attempts.size,0,'Caught or late forbidden I/O must fail the fixture');},
      async close(){try{assert.equal(attempts.size,0,'Caught or late forbidden I/O must fail the fixture');}finally{await cleanup();}}
    };
  }catch(error){await cleanup();throw error;}
}

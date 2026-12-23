import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const osEnvironment={};
for(const key of['SystemRoot','WINDIR','COMSPEC','PATHEXT','PATH','TEMP','TMP'])if(process.env[key]!==undefined)osEnvironment[key]=process.env[key];
// Only this fixed runner marker is retained in the test process, never the ERP child.
const runnerContext=process.env.NODE_TEST_CONTEXT==='child-v8'?{NODE_TEST_CONTEXT:'child-v8'}:{};
const originalEnvironment={...osEnvironment,...runnerContext,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true'};
process.env={...originalEnvironment};
const {installGlobalFinancialMasterIsolation}=await import('./fixtures/isolated-global-financial-master-runtime.mjs');
const isolation=installGlobalFinancialMasterIsolation();
const originalFetch=globalThis.fetch;
const {spawn}=await import('node:child_process');
const {createServer,request:httpRequest}=await import('node:http');
const {lstat,mkdir,mkdtemp,readdir,realpath,rmdir}=await import('node:fs/promises');
const {basename,dirname,isAbsolute,join,relative,resolve,sep}=await import('node:path');
const {fileURLToPath}=await import('node:url');

// The real catalogs/guards run with in-memory unit mocks and one loopback child.
const publicKey='p91-synthetic-public-key',canary='SYNTHETIC-P91-PRIVATE-DETAIL-DO-NOT-PRINT';
const unitEnvironment={...originalEnvironment,SUPABASE_URL:'http://127.0.0.1:9',SUPABASE_ANON_KEY:publicKey,SUPABASE_PUBLISHABLE_KEY:publicKey,SUPABASE_SERVICE_ROLE_KEY:canary,DISABLE_BACKGROUND_JOBS:'true'};
let accounting,banking,configuration,access,roles;
try{
 process.env=unitEnvironment;
 // The existing catalogs and matrix share live ESM bindings; initialize their
 // common matrix root before independently importing the public catalog APIs.
 roles=await import('../dist/modules/security-catalogs/role-access-matrix.module.js');
 [accounting,banking,configuration,access]=await Promise.all([
  import('../dist/modules/accounting-catalogs/accounting-catalogs.module.js'),
  import('../dist/modules/banking-catalogs/banking-catalogs.module.js'),
  import('../dist/modules/configuration-catalogs/configuration-catalogs.module.js'),
  import('../dist/modules/security-catalogs/global-financial-master-access.service.js')
 ]);
}finally{process.env={...originalEnvironment};}
after(()=>isolation.assertClean());

const masters=[
 {area:'accounting',slug:'account-groups',table:'account_group',id:'group_id',module:accounting,get:accounting.getAccountingCatalog,list:accounting.listAccountingRows,create:accounting.createAccountingRow,update:accounting.updateAccountingRow,remove:accounting.deleteAccountingRow,input:{group_code:'SYN',group_name:'Synthetic',category:'Activo',level:1,parent_id:null,nature:'Deudora',financial_statement:'Balance General',full_ifrs_only:false,pending_fx_revaluation:false,is_inactive:false}},
 {area:'banking',slug:'banks',table:'banks',id:'bank_id',module:banking,get:banking.getBankingCatalog,list:banking.listBankingRows,create:banking.createBankingRow,update:banking.updateBankingRow,remove:banking.deleteBankingRow,input:{bank_code:'SYN',bank_name:'Synthetic',country_id:1}},
 {area:'configuration',slug:'payment-methods',table:'payment_methods',id:'payment_method_id',module:configuration,get:configuration.getConfigurationCatalog,list:configuration.listConfigurationRows,create:configuration.createConfigurationRow,update:configuration.updateConfigurationRow,remove:configuration.deleteConfigurationRow,input:{method_code:'SYN',method_name:'Synthetic',category:'Synthetic',requires_bank_account:false,description:'Synthetic method'}},
 {area:'configuration',slug:'payment-terms',table:'payment_terms',id:'term_id',module:configuration,get:configuration.getConfigurationCatalog,list:configuration.listConfigurationRows,create:configuration.createConfigurationRow,update:configuration.updateConfigurationRow,remove:configuration.deleteConfigurationRow,input:{term_name:'Synthetic',days_due:30,discount_days:10,discount_percentage:2}}
];
for(const master of masters)master.resource=master.area+':'+master.slug;
const grant=(resource,view=true,create=true,edit=true,remove=true)=>({resourceKey:resource,canView:view,canCreate:create,canEdit:edit,canDelete:remove});
const allGrants=()=>[...masters.map(master=>grant(master.resource)),grant('accounting:chart-accounts')];
let tokenCounter=0;
const token=()=> 'Bearer p91-unit-'+(++tokenCounter);
const safe=error=>{
 assert.ok(!String(error.message).includes(canary));assert.ok(!String(error.stack).includes(canary));assert.equal(error.cause,undefined);
};
const denied=status=>error=>{assert.equal(error.status,status);safe(error);return true;};
function unit(name,work){
 test(name,async t=>{
  process.env={...unitEnvironment};roles.invalidateRoleAccessCaches();
  globalThis.fetch=async()=>isolation.deny('unexpected-unit-fetch');
  t.after(()=>{roles.invalidateRoleAccessCaches();globalThis.fetch=originalFetch;process.env=originalEnvironment;});
  await work(t);
 });
}
function mocked(grants=allGrants(),respond){
 const calls=[],dataCalls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(input instanceof Request?input.url:String(input)),headers=new Headers(init.headers);
  assert.equal(url.origin,'http://127.0.0.1:9','Only the synthetic unit provider is permitted');
  const call={path:url.pathname,query:url.search,method:(init.method??'GET').toUpperCase(),headers,body:init.body?JSON.parse(init.body):null,redirect:init.redirect};
  calls.push(call);
  assert.equal(headers.get('apikey'),publicKey);assert.ok(headers.get('authorization')?.startsWith('Bearer p91-unit-'));
  assert.notEqual(headers.get('apikey'),canary);assert.notEqual(headers.get('authorization'),'Bearer '+canary);
  if(url.pathname==='/rest/v1/rpc/security_my_role_access')return Response.json({isAdmin:false,grants});
  assert.ok(masters.some(master=>url.pathname==='/rest/v1/'+master.table),'Unexpected data endpoint');
  dataCalls.push(call);
  if(respond)return respond(call,dataCalls);
  const master=masters.find(item=>url.pathname.endsWith('/'+item.table));
  return Response.json([{[master.id]:7,...master.input,...call.body,...(call.method==='DELETE'?{deleted_row_detail:canary}:{})}],call.method==='GET'?{headers:{'Content-Range':'0-0/1'}}:undefined);
 };
 return{calls,dataCalls};
}
async function run(master,action,credential,body=master.input,catalog=master.get(master.slug),id=7){
 return action==='view'?master.list(catalog,credential):action==='create'?master.create(catalog,credential,body):action==='edit'?master.update(catalog,credential,id,body):master.remove(catalog,credential,id);
}

unit('all four direct modules retain authorized CRUD, canonical endpoints, JWT and public key without privileged credentials',async()=>{
 const f=mocked(),credential=token();
 for(const master of masters)for(const action of['view','create','edit','delete']){
  const result=await run(master,action,credential);
  if(action==='delete')assert.equal(result,null,'DELETE confirms one internal representation without returning the old row');
 }
 assert.equal(f.calls.filter(call=>call.path.startsWith('/rest/v1/rpc/')).length,1);
 assert.equal(f.dataCalls.length,16);
 for(const call of f.dataCalls){assert.equal(call.headers.get('authorization'),credential);assert.equal(call.headers.get('Content-Type'),'application/json');assert.equal(call.redirect,'error');if(call.method!=='GET')assert.equal(call.headers.get('Prefer'),'return=representation');}
});

unit('POST, PATCH and DELETE require exactly one returned object and reject absent, null, empty, multiple or non-object representations',async()=>{
 const cases=[
  ['absent',()=>new Response('')],
  ['null',()=>Response.json(null)],
  ['empty',()=>Response.json([])],
  ['multiple',()=>Response.json([{marker:canary},{marker:canary}])],
  ['no-content',()=>new Response(null,{status:204})],
  ['object',()=>Response.json({marker:canary})],
  ['null-row',()=>Response.json([null])],
  ['array-row',()=>Response.json([[]])],
  ['scalar-row',()=>Response.json([canary])]
 ];
 for(const master of masters)for(const action of['create','edit','delete'])for(const[label,response]of cases){
  const f=mocked(allGrants(),response);
  await assert.rejects(()=>run(master,action,token()),error=>{assert.equal(error.status,404,label+' '+master.resource+' '+action);safe(error);return true;});
  assert.equal(f.dataCalls.length,1);assert.equal(f.dataCalls[0].headers.get('Prefer'),'return=representation');
 }
});

unit('missing or malformed Bearer is rejected before permission lookup, validation and data IO',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;throw Error(canary);};
 const unreadable=new Proxy({},{get(){throw Error(canary);}});
 for(const master of masters)for(const action of['view','create','edit','delete'])for(const credential of['','Basic synthetic','Bearer','Bearer token with spaces']){
  await assert.rejects(()=>run(master,action,credential,unreadable),denied(401));
 }
 assert.equal(calls,0);
});

unit('an unrelated resource never authorizes a master or exposes input validation before denial',async()=>{
 const unreadable=new Proxy({},{get(){throw Error(canary);}});
 for(const master of masters){
  const f=mocked([grant('security:menus')]),credential=token();
  for(const action of['view','create','edit','delete'])await assert.rejects(()=>run(master,action,credential,unreadable),denied(403));
  assert.equal(f.dataCalls.length,0);
 }
});

unit('blind write grants require the same resource view and are denied before validating any payload',async()=>{
 const unreadable=new Proxy({},{get(){throw Error(canary);}});
 for(const master of masters){
  const f=mocked([grant(master.resource,false,true,true,true),grant('accounting:chart-accounts')]),credential=token();
  for(const action of['view','create','edit','delete'])await assert.rejects(()=>run(master,action,credential,unreadable),denied(403));
  assert.equal(f.dataCalls.length,0);
 }
});

unit('viewers read only, creators cannot edit/delete, and editors cannot create unrelated operations',async()=>{
 for(const master of masters)for(const[mode,grants,permitted]of[
  ['viewer',[grant(master.resource,true,false,false,false)],['view']],
  ['creator',[grant(master.resource,true,true,false,false)],['view','create']],
  ['editor',[grant(master.resource,true,false,true,false),grant('accounting:chart-accounts',true,false,true,false)],['view','edit']]
 ]){
  const f=mocked(grants),credential=token();
  for(const action of['view','create','edit','delete']){
   const count=f.dataCalls.length;
   if(permitted.includes(action)){await run(master,action,credential);assert.equal(f.dataCalls.length,count+1,mode+' '+master.resource+' '+action);}
   else{await assert.rejects(()=>run(master,action,credential),denied(403));assert.equal(f.dataCalls.length,count);}
  }
 }
});

unit('group EDIT always needs chart view plus edit even when posted flags have not changed',async()=>{
 const master=masters[0];
 for(const chart of[[],[grant('accounting:chart-accounts',true,false,false,false)],[grant('accounting:chart-accounts',false,false,true,false)]]){
  const f=mocked([grant(master.resource,true,false,true,false),...chart]);
  await assert.rejects(()=>run(master,'edit',token(),{...master.input,pending_fx_revaluation:false,is_inactive:false}),denied(403));
  assert.equal(f.dataCalls.length,0);
 }
 const f=mocked([grant(master.resource,true,false,true,false),grant('accounting:chart-accounts',true,false,true,false)]);
 await run(master,'edit',token());assert.equal(f.dataCalls.length,1);
});

unit('group DELETE needs direct group edit while CREATE and DELETE never demand chart edit',async()=>{
 const master=masters[0];
 let f=mocked([grant(master.resource,true,false,false,true)]);
 await assert.rejects(()=>run(master,'delete',token()),denied(403));assert.equal(f.dataCalls.length,0);
 f=mocked([grant(master.resource,true,false,true,true)]);await run(master,'delete',token());assert.equal(f.dataCalls.length,1);
 f=mocked([grant(master.resource,true,true,false,false)]);await run(master,'create',token());assert.equal(f.dataCalls.length,1);
 f=mocked([grant(master.resource,true,false,false,false)]);await run(master,'view',token());assert.equal(f.dataCalls.length,1);
});

unit('canonical catalog definitions ignore forged tables, primary keys and writable audit fields',async()=>{
 for(const master of masters){
  const f=mocked(),credential=token(),real=master.get(master.slug);
  const forged={...real,table:'audit_log',primaryKey:'created_by_email',fields:[{key:'created_by_email',type:'text',required:true}]};
  const body={...master.input,[master.id]:9999,created_by_email:canary,updated_actor_source:canary};
  for(const action of['view','create','edit','delete'])await run(master,action,credential,body,forged);
  assert.equal(f.dataCalls.length,4);
  for(const call of f.dataCalls){
   assert.equal(call.path,'/rest/v1/'+master.table);assert.ok(!call.query.includes('created_by_email'));
   if(call.body){assert.equal(master.id in call.body,false);assert.equal('created_by_email'in call.body,false);assert.equal('updated_actor_source'in call.body,false);assert.ok(!JSON.stringify(call.body).includes(canary));}
  }
 }
});

unit('a disguised protected table cannot bypass its module guard through an unrelated slug',async()=>{
 for(const master of masters){
  const f=mocked([]),credential=token(),forged={...master.get(master.slug),slug:'not-a-master',table:master.table};
  await assert.rejects(()=>run(master,'view',credential,master.input,forged),error=>{assert.ok([400,403].includes(error.status));safe(error);return true;});
  assert.equal(f.dataCalls.length,0);
 }
});

unit('invalid IDs fail after authorization and before payload validation or master IO',async()=>{
 const unreadable=new Proxy({},{get(){throw Error(canary);}});
 for(const master of masters)for(const id of[0,-1,1.5,Number.MAX_SAFE_INTEGER+1,NaN]){
  const f=mocked(),credential=token();
  for(const action of['edit','delete'])await assert.rejects(()=>run(master,action,credential,unreadable,master.get(master.slug),id),denied(400));
  assert.equal(f.dataCalls.length,0);
 }
});

unit('request adapter rejects noncanonical methods and queries before permissions and overrides caller credential headers',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;throw Error(canary);};
 for(const[resource,query,init]of[
  ['not-a-master','',{}],['banking:banks','/../audit_log',{}],['banking:banks','?select=*\n',{}],['banking:banks','?select=*#fragment',{}],['banking:banks','',{method:'PUT'}]
 ])await assert.rejects(()=>access.globalFinancialMasterRequest(resource,token(),query,init),denied(400));
 assert.equal(calls,0);
 const f=mocked(),credential=token();
 await access.globalFinancialMasterRequest('banking:banks',credential,'?select=bank_id',{headers:{apikey:canary,Authorization:'Bearer '+canary},redirect:'follow'});
 assert.equal(f.dataCalls.length,1);assert.equal(f.dataCalls[0].headers.get('authorization'),credential);assert.equal(f.dataCalls[0].headers.get('apikey'),publicKey);assert.equal(f.dataCalls[0].redirect,'error');
 for(const method of['POST','PATCH','DELETE']){
  const result=await access.globalFinancialMasterRequest('banking:banks',credential,'?bank_id=eq.7',{method,headers:{Prefer:'return=minimal'}});
  assert.equal(f.dataCalls.at(-1).headers.get('Prefer'),'return=representation');
  if(method==='DELETE')assert.equal(result,null);
 }
});

unit('SQL errors and malformed JSON bodies never expose provider messages, hints, details or canaries',async()=>{
 for(const[status,code,expected]of[[403,'42501',403],[401,'',401],[409,'23503',400],[400,'P0001',400],[500,'XX000',500]]){
  const f=mocked(allGrants(),()=>Response.json({message:canary,details:canary,hint:canary,code},{status}));
  await assert.rejects(()=>run(masters[1],'create',token()),denied(expected));assert.equal(f.dataCalls.length,1);
 }
 for(const status of[200,403,500]){
  mocked(allGrants(),()=>new Response(canary,{status}));
  await assert.rejects(()=>run(masters[1],'view',token()),error=>{assert.ok([403,500].includes(error.status));safe(error);return true;});
 }
});

unit('permission-provider and transport failures are sanitized before any confidential detail can escape',async()=>{
 globalThis.fetch=async()=>new Response(canary,{status:200});
 await assert.rejects(()=>run(masters[1],'view',token()),denied(500));
 roles.invalidateRoleAccessCaches();
 globalThis.fetch=async()=>Response.json({message:canary,code:'42501'},{status:403});
 await assert.rejects(()=>run(masters[1],'view',token()),denied(403));
 mocked(allGrants(),()=>{throw Error(canary);});
 await assert.rejects(()=>run(masters[1],'create',token()),error=>{assert.ok([500,503].includes(error.status));safe(error);return true;});
});

unit('account groups and banks preserve complete authorized pagination beyond 500 rows using exact response ranges',async()=>{
 for(const master of masters.slice(0,2)){
  const total=1001,credential=token();
  const f=mocked(allGrants(),call=>{
   const query=new URLSearchParams(call.query),offset=Number(query.get('offset'));
   assert.equal(call.method,'GET');assert.equal(query.get('select'),'*');assert.equal(query.get('order'),master.id+'.asc');
   assert.equal(query.get('limit'),'500');assert.ok([0,500,1000].includes(offset));assert.equal([...query].length,4);
   assert.equal(call.headers.get('Prefer'),'count=exact');
   const rows=Array.from({length:Math.min(500,total-offset)},(_,index)=>({[master.id]:offset+index+1,...master.input}));
   return Response.json(rows,{headers:{'Content-Range':offset+'-'+(offset+rows.length-1)+'/'+total}});
  });
  const rows=await run(master,'view',credential);
  assert.equal(rows.length,total);assert.deepEqual(rows.map(row=>row[master.id]),Array.from({length:total},(_,index)=>index+1));
  assert.deepEqual(f.dataCalls.map(call=>new URLSearchParams(call.query).get('offset')),['0','500','1000']);
  for(const call of f.dataCalls){assert.equal(call.headers.get('authorization'),credential);assert.equal(call.redirect,'error');}
 }
});

unit('account groups and banks reject incomplete or inconsistent paginated response ranges without returning partial rows',async()=>{
 for(const master of masters.slice(0,2))for(const mode of['missing-tail','changed-total','wrong-offset','malformed-range']){
  const f=mocked(allGrants(),(call,calls)=>{
   const first=calls.length===1;
   const rows=first?Array.from({length:500},(_,index)=>({[master.id]:index+1,...master.input})):mode==='missing-tail'?[]:[{[master.id]:501,...master.input}];
   const range=first?(mode==='malformed-range'?'invalid':'0-499/501'):mode==='missing-tail'?'*/501':mode==='changed-total'?'500-500/502':'0-0/501';
   return Response.json(rows,{headers:{'Content-Range':range}});
  });
  await assert.rejects(()=>run(master,'view',token()),denied(503));
  assert.equal(f.dataCalls.length,mode==='malformed-range'?1:2);
  assert.deepEqual(f.dataCalls.map(call=>new URLSearchParams(call.query).get('offset')),mode==='malformed-range'?['0']:['0','500']);
 }
});

const workspace=resolve(dirname(fileURLToPath(import.meta.url)),'..');
function inside(parent,target){const part=relative(parent,target);return part!==''&&part!=='..'&&!part.startsWith('..'+sep)&&!isAbsolute(part);}
async function httpFixture(t){
 let child,childState,upstream,directory,base,canonicalWorkspace,port,diagnostic='',blocked=false,leaked=false;
 const calls=[],unexpected=[],blockedKinds=new Set();
 async function waitClosed(timeout){return Promise.race([childState.completion.then(()=>true),new Promise(done=>{const timer=setTimeout(()=>done(false),timeout);childState.completion.then(()=>clearTimeout(timer));})]);}
 async function stopChild(){
  if(!child||childState.closed)return;
  child.kill();if(!await waitClosed(3000)){child.kill('SIGKILL');assert.ok(await waitClosed(3000),'Child close must be confirmed before cleanup');}
 }
 const capture=data=>{
  const combined=diagnostic+data.toString();
  blocked||=combined.includes('P183_BLOCKED:');
  for(const match of combined.matchAll(/P183_BLOCKED:([a-z-]+)/g))blockedKinds.add(match[1]);
  leaked||=[canary,publicKey,'p91-synthetic-device-with-enough-entropy',...profiles.keys()].some(value=>combined.includes(value));
  diagnostic=combined.slice(-8000);
 };
 t.after(async()=>{
  try{await stopChild();assert.equal(blocked,false,'No caught or late forbidden IO may be hidden');assert.equal(leaked,false,'No provider context or token may be hidden by truncation or shutdown');}
  finally{
   if(upstream){upstream.closeAllConnections();if(upstream.listening)await new Promise(done=>upstream.close(done));}
   if(directory){
    assert.ok(!child||childState?.closed,'Keep fixture CWD until child close is confirmed');
    assert.equal(await realpath(workspace),canonicalWorkspace);assert.equal(await realpath(join(canonicalWorkspace,'.local-tools')),base);
    const entry=await lstat(directory);assert.ok(entry.isDirectory()&&!entry.isSymbolicLink());const target=await realpath(directory);
    assert.equal(target,directory);assert.ok(inside(base,target)&&inside(canonicalWorkspace,target)&&basename(target).startsWith('p91-master-api-'));
    assert.deepEqual(await readdir(target),[],'Only the owned empty fixture CWD may be removed');await rmdir(target);
   }
  }
 });
 canonicalWorkspace=await realpath(workspace);
 const namedBase=join(canonicalWorkspace,'.local-tools');
 try{const entry=await lstat(namedBase);assert.ok(entry.isDirectory()&&!entry.isSymbolicLink());}
 catch(error){if(error.code!=='ENOENT')throw error;await mkdir(namedBase);}
 base=await realpath(namedBase);assert.ok(inside(canonicalWorkspace,base));assert.equal(relative(canonicalWorkspace,base),'.local-tools');
 const created=await mkdtemp(join(base,'p91-master-api-'));directory=await realpath(created);
 assert.equal(created,directory);assert.ok(inside(base,directory)&&inside(canonicalWorkspace,directory));assert.deepEqual(await readdir(directory),[]);
 const profiles=new Map(),headersSeen=[];
 let serial=0;
 function profile(master,mode='full'){
  const bearer='Bearer p91-http-'+(++serial);let grants;
  if(mode==='wrong')grants=[grant('security:menus')];
  else if(mode==='blind')grants=[grant(master.resource,false,true,true,true)];
  else if(mode==='viewer')grants=[grant(master.resource,true,false,false,false)];
  else if(mode==='creator')grants=[grant(master.resource,true,true,false,false)];
  else if(mode==='editor-no-chart')grants=[grant(master.resource,true,false,true,false)];
  else if(mode==='deleter-no-edit')grants=[grant(master.resource,true,false,false,true)];
  else if(mode==='group-deleter')grants=[grant(master.resource,true,false,true,true)];
  else grants=allGrants();
  profiles.set(bearer,{grants,mode});return bearer;
 }
 upstream=createServer(async(request,response)=>{
  response.setHeader('Content-Type','application/json');
  const credentials=request.headers.authorization,selected=profiles.get(credentials);
  const chunks=[];for await(const chunk of request)chunks.push(chunk);const raw=Buffer.concat(chunks).toString();
  const call={path:request.url,method:request.method,authorization:credentials,key:request.headers.apikey,prefer:request.headers.prefer,body:raw?JSON.parse(raw):null};calls.push(call);
  if(!selected){unexpected.push(request.url);response.writeHead(403);response.end('{}');return;}
  if(request.url==='/rest/v1/rpc/assert_request_access'){
   response.end(JSON.stringify(selected.mode==='expired'?{allowed:false,reason:'SESSION_INVALID'}:{allowed:true,roleAccess:{isAdmin:false,grants:selected.grants}}));return;
  }
  if(request.url==='/rest/v1/rpc/security_my_role_access'){response.end(JSON.stringify({isAdmin:false,grants:selected.grants}));return;}
  const url=new URL(request.url,'http://127.0.0.1'),master=masters.find(item=>url.pathname==='/rest/v1/'+item.table);
  if(!master){unexpected.push(request.url);response.writeHead(500);response.end('{}');return;}
  headersSeen.push(call);
  if(selected.mode==='db-error'){response.writeHead(403);response.end(JSON.stringify({code:'42501',message:canary,details:canary,hint:canary}));return;}
  if(selected.mode==='bad-json'){response.end(canary);return;}
  if(selected.mode==='empty-write'){response.end('[]');return;}
  if(selected.mode==='multiple-write'){response.end(JSON.stringify([{[master.id]:7,private_detail:canary},{[master.id]:8,private_detail:canary}]));return;}
  if(selected.mode==='null-write'){response.end('null');return;}
  if(selected.mode==='write-204'){response.writeHead(204);response.end();return;}
  if(request.method==='DELETE'){response.end(JSON.stringify([{[master.id]:7,private_deleted_detail:canary}]));return;}
  if(request.method==='GET')response.setHeader('Content-Range','0-0/1');
  response.end(JSON.stringify([{[master.id]:7,...master.input,...call.body}]));
 });
 await new Promise(resolveListen=>upstream.listen(0,'127.0.0.1',resolveListen));
 const reservation=createServer();await new Promise(resolveListen=>reservation.listen(0,'127.0.0.1',resolveListen));port=reservation.address().port;await new Promise(resolveClose=>reservation.close(resolveClose));
 const upstreamOrigin='http://127.0.0.1:'+upstream.address().port;isolation.configureHttp(upstreamOrigin,port);
 const env={...osEnvironment,PORT:String(port),NODE_ENV:'test',SUPABASE_URL:upstreamOrigin,SUPABASE_ANON_KEY:publicKey,SUPABASE_PUBLISHABLE_KEY:publicKey,DISABLE_BACKGROUND_JOBS:'true',AUTH_REQUEST_ACCESS_CACHE_TTL_MS:'0',P183_GLOBAL_FINANCIAL_MASTER_CHILD:'true',P183_UPSTREAM_ORIGIN:upstreamOrigin};
 const allowedEnvironment=new Set([...Object.keys(osEnvironment),'PORT','NODE_ENV','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_PUBLISHABLE_KEY','DISABLE_BACKGROUND_JOBS','AUTH_REQUEST_ACCESS_CACHE_TTL_MS','P183_GLOBAL_FINANCIAL_MASTER_CHILD','P183_UPSTREAM_ORIGIN']);
 assert.ok(Object.keys(env).every(key=>allowedEnvironment.has(key)));
 for(const key of['SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_PASSWORD','SMTP_PASSWORD','SUPABASE_ACCESS_TOKEN','NODE_OPTIONS','NODE_TEST_CONTEXT','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','ERP_TEST_PASSWORD'])assert.equal(Object.hasOwn(env,key),false);
 child=spawn(process.execPath,['--import',new URL('./fixtures/isolated-global-financial-master-runtime.mjs',import.meta.url).href,join(workspace,'dist/server.js')],{cwd:directory,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
 childState={closed:false,failed:false};childState.completion=new Promise(done=>{child.once('close',()=>{childState.closed=true;done();});child.once('error',()=>{childState.failed=true;});});
 for(const stream of[child.stdout,child.stderr])stream.on('data',capture);
 const send=(master,method='GET',bearer,body=master?.input,path)=>new Promise((resolveResponse,reject)=>{
  const data=method==='GET'?null:JSON.stringify(body??{}),target=path??('/api/'+master.area+'/'+master.slug+(method==='PATCH'||method==='DELETE'?'/7':''));
  const request=httpRequest({hostname:'127.0.0.1',port,path:target,method,agent:false,headers:{
   ...(bearer?{Authorization:bearer,'X-Device-Token':'p91-synthetic-device-with-enough-entropy'}:{}),
   ...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{})
  }},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>{const text=Buffer.concat(chunks).toString();resolveResponse({status:response.statusCode,text,json:()=>JSON.parse(text)});});});
  request.on('error',reject);request.setTimeout(5000,()=>request.destroy(Error('Isolated API request timed out')));request.end(data);
 });
 let ready=false;
 for(let attempt=0;attempt<100;attempt++){
  if(childState.failed)throw Error('Isolated router process could not start');if(childState.closed)break;
  try{if((await send(null,'GET',undefined,undefined,'/api/health')).status===200){ready=true;break;}}
  catch(error){if(error.code==='EACCES')throw Error('Loopback networking is blocked for this isolated test');}
  await new Promise(resolveWait=>setTimeout(resolveWait,100));
 }
 assert.ok(ready,'Isolated router failed to start: '+JSON.stringify({exit:child.exitCode,closed:childState.closed,failed:childState.failed,blocked,blockedKinds:[...blockedKinds].sort()}));
 return{send,profile,calls,headersSeen,unexpected,directory};
}

test('real router authorizes all four CRUD resources, session failures and group dependencies with only loopback synthetic data',async t=>{
 const f=await httpFixture(t),dataCount=()=>f.headersSeen.length;
 for(const master of masters){
  let bearer=f.profile(master),expected={GET:200,POST:201,PATCH:200,DELETE:200};
  for(const method of['GET','POST','PATCH','DELETE']){
   const count=dataCount(),response=await f.send(master,method,bearer,{...master.input,[master.id]:9999,created_by_email:canary});
   assert.equal(response.status,expected[method],master.resource+' '+method+' '+response.text);assert.equal(dataCount(),count+1);
   const call=f.headersSeen.at(-1);assert.equal(call.authorization,bearer);assert.equal(call.key,publicKey);
   if(method!=='GET')assert.equal(call.prefer,'return=representation');
   if(method==='DELETE'){assert.deepEqual(response.json(),{success:true});assert.ok(!response.text.includes(canary));}
   if(call.body){assert.equal(master.id in call.body,false);assert.equal('created_by_email'in call.body,false);}
  }
  for(const mode of['wrong','blind']){
   bearer=f.profile(master,mode);
   for(const method of['GET','POST','PATCH','DELETE']){const count=dataCount(),response=await f.send(master,method,bearer,{});assert.equal(response.status,403);assert.equal(dataCount(),count);}
  }
  let count=dataCount();assert.equal((await f.send(master,'GET')).status,401);assert.equal(dataCount(),count);
  bearer=f.profile(master,'expired');count=dataCount();assert.equal((await f.send(master,'GET',bearer)).status,401);assert.equal(dataCount(),count);
 }
 for(const master of masters)for(const method of['POST','PATCH','DELETE'])for(const mode of['empty-write','multiple-write','null-write','write-204']){
  const response=await f.send(master,method,f.profile(master,mode));
  assert.equal(response.status,404,master.resource+' '+method+' '+mode);
  assert.ok(!response.text.includes(canary));assert.ok(!response.text.includes('"success":true'));
  assert.equal(response.json().error.status,404);
 }
 const group=masters[0];
 for(const[mode,method,status]of[['editor-no-chart','PATCH',403],['deleter-no-edit','DELETE',403],['group-deleter','DELETE',200],['creator','POST',201],['viewer','GET',200]]){
  const count=dataCount(),response=await f.send(group,method,f.profile(group,mode),group.input);
  assert.equal(response.status,status,mode);assert.equal(dataCount(),count+Number(status!==403));
 }
 for(const[mode,status]of[['db-error',403],['bad-json',500]]){
  const response=await f.send(masters[1],'GET',f.profile(masters[1],mode));assert.equal(response.status,status);
  assert.ok(!response.text.includes(canary));assert.ok(response.json().error.message.length>0);
 }
 assert.deepEqual(f.unexpected,[]);assert.deepEqual(await readdir(f.directory),[]);
 assert.ok(f.calls.every(call=>call.key===publicKey&&call.authorization?.startsWith('Bearer p91-http-')));
 assert.ok(f.headersSeen.every(call=>/^\/rest\/v1\/(account_group|banks|payment_methods|payment_terms)(?:\?|$)/.test(call.path)));
});

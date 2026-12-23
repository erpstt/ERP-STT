import assert from'node:assert/strict';import{test,beforeEach,afterEach,after}from'node:test';
assert.deepEqual(process.argv.slice(2),[],'Only synthetic credentials/RPC are supported');
const{isolatedLoginCredentialDatabase}=await import('./fixtures/isolated-login-credential-limit.mjs'),runtime=await isolatedLoginCredentialDatabase('module');
after(()=>runtime.close());
const oldEnvironment=process.env,oldFetch=globalThis.fetch,env={};for(const key of Object.keys(oldEnvironment))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))env[key]=oldEnvironment[key];
Object.assign(env,{NODE_ENV:'test',SUPABASE_URL:'https://login.example.invalid',SUPABASE_ANON_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:'fake-service',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false'});
process.env={...env};
const{SupabaseAuthRepository}=await import('../dist/modules/auth/repositories/auth.repository.js'),{withSupabaseRequestSignal}=await import('../dist/core/database/supabase.client.js');
const input={email:'synthetic@example.invalid',password:'synthetic-existing-password',deviceToken:'synthetic-device-token-long-enough'},uid='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',canary='M01_SYNTHETIC_PRIVATE_CANARY',encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url'),tokenExpiry=Math.floor(Date.now()/1000)+900;
const violations=new Set();function checked(run){try{return run();}catch(error){violations.add('synthetic transport contract');throw error;}}
function provider(extra={}){return{access_token:'header.'+encode({sub:uid,session_id:sid,exp:tokenExpiry})+'.signature',refresh_token:'fake-refresh',user:{id:uid,email:input.email},...extra};}
beforeEach(()=>{process.env={...env};violations.clear();});afterEach(()=>{process.env=oldEnvironment;globalThis.fetch=oldFetch;runtime.assertClean();assert.equal(violations.size,0,'Caught mock assertion cannot hide an unexpected capability');});
const names={reserve:'/rest/v1/rpc/security_reserve_login_credential_attempt',finish:'/rest/v1/rpc/security_finish_login_credential_attempt',auth:'/auth/v1/token',logout:'/auth/v1/logout',erp:'/rest/v1/rpc/security_register_login',history:'/rest/v1/password_history'};
function fixture(options={}){
 const calls=[],state=new Map(),counts=new Map(),unexpected=[];
 globalThis.fetch=async(url,init={})=>{
  const{target,body,headers}=checked(()=>{const target=new URL(String(url)),body=init.body?JSON.parse(init.body):null,headers=new Headers(init.headers);assert.equal(target.origin,env.SUPABASE_URL);assert.ok(Object.values(names).includes(target.pathname));return{target,body,headers};});
  const call={path:target.pathname,method:init.method??'GET',body,signal:init.signal,headers};calls.push(call);const count=(counts.get(call.path)??0)+1;counts.set(call.path,count);
  if([names.reserve,names.finish].includes(call.path)){
   checked(()=>{assert.equal(init.method,'POST');assert.equal(headers.get('apikey'),'fake-service');assert.equal(headers.get('authorization'),'Bearer fake-service');assert.equal(init.signal.aborted,false);});
   const id=body.p_request_id;checked(()=>assert.match(id,/^[0-9a-f-]{36}$/));const kind=call.path===names.reserve?'reserve':'finish';
   if(kind==='reserve'){checked(()=>{assert.match(body.p_pair_digest,/^[0-9a-f]{64}$/);assert.ok(body.p_ip_digest===null||/^[0-9a-f]{64}$/.test(body.p_ip_digest));});if(!state.has(id))state.set(id,'PENDING');}
   else{checked(()=>assert.equal(typeof body.p_success,'boolean'));if(state.get(id)==='PENDING')state.set(id,body.p_success?'SUCCEEDED':'FAILED');}
   const reply={version:1,requestId:id,status:kind==='reserve'?'reserved':'accepted'};
   if(options[kind])return options[kind]({call,count,reply,state});return Response.json(reply);
  }
  if(call.path===names.auth){checked(()=>{assert.equal(target.search,'?grant_type=password');assert.deepEqual(body,{email:input.email,password:input.password});});return options.auth?options.auth({call,count}):Response.json(provider());}
  if(call.path===names.logout){checked(()=>{assert.equal(target.search,'?scope=local');assert.equal(headers.get('authorization'),'Bearer '+provider().access_token);assert.equal(init.signal.aborted,false);});return options.logout?options.logout({call,count}):new Response(null,{status:204});}
  if(call.path===names.erp)return options.erp?options.erp({call,count}):Response.json({userId:1,expiresAt:new Date(Date.now()+900000).toISOString()});
  if(call.path===names.history)return options.history?options.history({call,count}):Response.json([{history_id:1}]);
  unexpected.push(call.path);violations.add('unexpected synthetic request');throw Error('No external I/O');
 };return{calls,state,counts,unexpected};
}
const signIn=()=>new SupabaseAuthRepository().signIn(input,'192.0.2.5');
const failed=status=>error=>{assert.equal(error.status,status);assert.equal(error.message.includes(canary),false);assert.equal(JSON.stringify(error).includes(canary),false);return true;};

test('shared429 rejects before credentials and keeps the existing Retry-After error type',async()=>{
 const f=fixture({reserve:({reply})=>Response.json({...reply,status:'limited',retryAfterSeconds:123})});await assert.rejects(signIn(),error=>{assert.equal(error.status,429);assert.equal(error.retryAfterSeconds,123);return true;});assert.deepEqual(f.calls.map(call=>call.path),[names.reserve]);
});
test('unavailable shared storage cannot silently fall back to local-only credentials',async()=>{
 for(const response of[()=>Response.json({message:canary},{status:500}),()=>new Response('{bad json',{headers:{'Content-Type':'application/json'}}),()=>{throw Error(canary);}]){const f=fixture({reserve:response});await assert.rejects(signIn(),failed(503));assert.deepEqual(f.calls.map(call=>call.path),[names.reserve,names.reserve]);assert.equal(new Set(f.calls.map(call=>call.body.p_request_id)).size,1);}
});
test('RPC control JSON requires exact version, UUID, discriminant, fields and bounded integer retry',async()=>{
 for(const mutate of[reply=>({...reply,version:2}),reply=>({...reply,requestId:sid}),reply=>({...reply,status:true}),reply=>({...reply,status:'accepted'}),reply=>({...reply,extra:canary}),reply=>({...reply,status:'limited',retryAfterSeconds:'1'}),reply=>({...reply,status:'limited',retryAfterSeconds:0}),reply=>({...reply,status:'limited',retryAfterSeconds:901}),reply=>({...reply,status:'limited',retryAfterSeconds:1.5})]){const f=fixture({reserve:({reply})=>Response.json(mutate(reply))});await assert.rejects(signIn(),failed(503));assert.equal(f.calls.length,2);}
});
test('successful credentials are confirmed before ERP registration and session payloads stay unchanged',async()=>{
 const f=fixture(),result=await signIn();assert.equal(result.accessToken,provider().access_token);assert.equal(result.user.email,input.email);assert.equal(result.refreshCredential.refreshToken,'fake-refresh');assert.deepEqual(f.calls.map(call=>call.path),[names.reserve,names.auth,names.finish,names.erp,names.history]);assert.equal(f.calls[2].body.p_success,true);
});
test('credential rejection and network failure finalize one failed reservation before returning',async()=>{
 for(const auth of[()=>Response.json({message:'Invalid login credentials'},{status:400}),()=>{throw Error('Synthetic network failure');}]){const f=fixture({auth});await assert.rejects(signIn());assert.deepEqual(f.calls.map(call=>call.path),[names.reserve,names.auth,names.finish]);assert.equal(f.calls[2].body.p_success,false);assert.equal([...f.state.values()][0],'FAILED');}
});
test('lost reservation and finish acknowledgements retry the same id without replaying credentials',async()=>{
 const f=fixture({reserve:({reply,count})=>{if(count===1)throw Error('Synthetic lost reserve acknowledgement');return Response.json(reply);},finish:({reply,count})=>{if(count===1)throw Error('Synthetic lost finish acknowledgement');return Response.json(reply);}});await signIn();assert.equal(f.counts.get(names.auth),1);assert.equal(f.counts.get(names.reserve),2);assert.equal(f.counts.get(names.finish),2);assert.equal(f.counts.get(names.logout),undefined);const ids=f.calls.filter(call=>[names.reserve,names.finish].includes(call.path)).map(call=>call.body.p_request_id);assert.equal(new Set(ids).size,1);assert.equal([...f.state.values()][0],'SUCCEEDED');
});
test('lost success confirmation revokes Auth and never registers ERP, returns tokens or changes outcome to failure',async()=>{
 const f=fixture({finish:()=>{throw Error(canary);}});await assert.rejects(signIn(),failed(503));assert.deepEqual(f.calls.map(call=>call.path),[names.reserve,names.auth,names.finish,names.finish,names.logout]);assert.ok(f.calls.filter(call=>call.path===names.finish).every(call=>call.body.p_success===true));
});
test('stale lease and opposite/unknown reservation results stay closed and revoke the newly issued session',async()=>{
 const f=fixture({finish:({reply})=>Response.json({...reply,status:'rejected'})});await assert.rejects(signIn(),failed(503));assert.deepEqual(f.calls.map(call=>call.path),[names.reserve,names.auth,names.finish,names.logout]);
});
test('control finalization and compensating logout use fresh contexts after the HTTP signal aborts',async()=>{
 const parent=new AbortController(),f=fixture({finish:()=>{parent.abort(Error('Synthetic client disconnect after parsed Auth'));throw Error('Synthetic acknowledgement lost');}});await assert.rejects(withSupabaseRequestSignal(parent.signal,signIn),failed(503));assert.equal(parent.signal.aborted,true);assert.equal(f.counts.get(names.finish),2);assert.equal(f.counts.get(names.logout),1);assert.equal(f.counts.get(names.erp),undefined);
});
test('known provider token is revoked for invalid identity/user/session payloads before failed completion',async()=>{
 for(const change of[{user:null},{user:{id:'not-a-uuid',email:input.email}},{refresh_token:null}]){const f=fixture({auth:()=>Response.json(provider(change))});await assert.rejects(signIn());assert.deepEqual(f.calls.map(call=>call.path),[names.reserve,names.auth,names.logout,names.finish]);assert.equal(f.calls.at(-1).body.p_success,false);}
});
test('ERP, history and post-confirmation aborted requests keep the credential success and still revoke Auth',async()=>{
 for(const mode of['erp','history','aborted']){const parent=new AbortController(),options={};if(mode==='erp')options.erp=()=>Response.json({message:canary},{status:403});if(mode==='history')options.history=()=>Response.json({message:canary},{status:403});if(mode==='aborted')options.finish=({reply})=>{parent.abort(Error('Synthetic disconnect after confirmation'));return Response.json(reply);};const f=fixture(options);await assert.rejects(withSupabaseRequestSignal(parent.signal,signIn));assert.equal(f.counts.get(names.finish),1);assert.equal(f.calls.find(call=>call.path===names.finish).body.p_success,true);assert.equal(f.counts.get(names.logout),1);}
});
test('missing shared configuration rejects before any credential request',async()=>{
 for(const key of['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY']){process.env={...env};const f=fixture();delete process.env[key];await assert.rejects(signIn(),error=>error.status===503);assert.equal(f.calls.length,0);}
});
test('only bounded opaque digests enter control RPCs and proxy aggregation remains opt-in',async()=>{
 const pairs=[];for(const trust of[undefined,'false','true']){if(trust===undefined)delete process.env.TRUST_CLOUDFLARE_PROXY;else process.env.TRUST_CLOUDFLARE_PROXY=trust;const f=fixture();await signIn();const body=f.calls[0].body,serialized=JSON.stringify(body);pairs.push(body.p_pair_digest);assert.equal(serialized.includes(input.email),false);assert.equal(serialized.includes(input.password),false);assert.equal(serialized.includes('192.0.2.5'),false);assert.equal(body.p_ip_digest===null,trust!=='true');}assert.equal(new Set(pairs).size,1);
});
test('both hanging control attempts abort on their own fixed deadline before any credential request',{timeout:20000},async()=>{
 const keepAlive=setInterval(()=>{},1000);try{const f=fixture({reserve:({call})=>new Promise((resolve,reject)=>call.signal.addEventListener('abort',()=>reject(Error('Synthetic control deadline')),{once:true}))});await assert.rejects(signIn(),failed(503));assert.equal(f.calls.length,2);assert.ok(f.calls.every(call=>call.signal.aborted));}finally{clearInterval(keepAlive);}
});
test('a hanging compensating logout has its own five-second deadline and still returns no credentials',{timeout:15000},async()=>{
 const keepAlive=setInterval(()=>{},1000);try{const f=fixture({finish:()=>{throw Error('Synthetic ambiguous completion');},logout:({call})=>new Promise((resolve,reject)=>call.signal.addEventListener('abort',()=>reject(Error('Synthetic logout deadline')),{once:true}))});await assert.rejects(signIn(),failed(503));assert.equal(f.counts.get(names.logout),1);assert.equal(f.calls.at(-1).signal.aborted,true);assert.equal(f.counts.get(names.erp),undefined);}finally{clearInterval(keepAlive);}
});

test('body byte caps reject valid oversized control and Auth JSON before ERP or credentials',async()=>{
 for(const kind of['reserve','finish','auth']){
  const options={};options[kind]=({reply})=>new Response(' '.repeat((kind==='auth'?256:16)*1024)+JSON.stringify(reply??provider()));
  const f=fixture(options);await assert.rejects(signIn(),failed(503));assert.equal(f.counts.get(names.erp),undefined);
  if(kind==='reserve')assert.equal(f.counts.get(names.auth),undefined);
  if(kind==='finish'){assert.equal(f.counts.get(names.logout),1);assert.ok(f.calls.filter(c=>c.path===names.finish).every(c=>c.body.p_success));}
  if(kind==='auth'){assert.equal(f.calls.at(-1).body.p_success,false);assert.equal(f.counts.get(names.logout),undefined);}
 }
});

test('expired monotonic credential budget prevents POST Auth even when reservation acknowledgement is valid',async()=>{
 const{performance}=await import('node:perf_hooks'),descriptor=Object.getOwnPropertyDescriptor(performance,'now'),original=performance.now.bind(performance);let elapsed=0;
 Object.defineProperty(performance,'now',{configurable:true,value:()=>original()+elapsed});
 try{const f=fixture({reserve:({reply})=>{elapsed=100001;return Response.json(reply);}});await assert.rejects(signIn(),failed(503));assert.equal(f.counts.get(names.auth),undefined);assert.equal(f.calls.at(-1).body.p_success,false);}
 finally{if(descriptor)Object.defineProperty(performance,'now',descriptor);else delete performance.now;}
});

test('Auth body timeout includes headers and is never restarted by later chunks',{timeout:5000},async()=>{
 process.env.SUPABASE_REQUEST_TIMEOUT_MS='1000';let cancelled=0,finish,chunks;
 try{
  const f=fixture({auth:()=>new Response(new ReadableStream({start(controller){chunks=setInterval(()=>controller.enqueue(new TextEncoder().encode(' ')),200);finish=setTimeout(()=>{clearInterval(chunks);controller.enqueue(new TextEncoder().encode(JSON.stringify(provider())));controller.close();},2500);},cancel(){cancelled++;clearInterval(chunks);clearTimeout(finish);}}))}),start=Date.now();
  await assert.rejects(signIn(),failed(503));assert.ok(Date.now()-start>=800&&Date.now()-start<2000);assert.equal(cancelled,1);assert.equal(f.counts.get(names.erp),undefined);assert.equal(f.calls.at(-1).body.p_success,false);
 }finally{clearInterval(chunks);clearTimeout(finish);}
});

test('post-confirmation ERP and history bodies share a bounded budget and revoke without changing success to failure',{timeout:8000},async()=>{
 for(const kind of['erp','history']){
  process.env.SUPABASE_REQUEST_TIMEOUT_MS='1000';let cancelled=0;const options={};
  options[kind]=()=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{'));},cancel(){cancelled++;}}));
  const keepAlive=setInterval(()=>{},1000);try{const f=fixture(options),start=Date.now();await assert.rejects(signIn(),failed(503));assert.ok(Date.now()-start>=800&&Date.now()-start<2500);assert.equal(cancelled,1);assert.equal(f.counts.get(names.logout),1);assert.equal(f.counts.get(names.finish),1);assert.equal(f.calls.find(c=>c.path===names.finish).body.p_success,true);}finally{clearInterval(keepAlive);}
 }
});

test('post-confirmation response byte caps are503 while existing provisioning and history errors retain their contract',async()=>{
 for(const kind of['erp','history']){
  const options={};options[kind]=()=>new Response(' '.repeat(16*1024)+'{}');const f=fixture(options);await assert.rejects(signIn(),failed(503));assert.equal(f.counts.get(names.logout),1);assert.equal(f.counts.get(names.finish),1);
 }
 const provisioning=fixture({erp:()=>Response.json({message:canary},{status:403})});await assert.rejects(signIn(),error=>{assert.equal(error.status,undefined);assert.match(error.message,/aprovisionado/);return true;});assert.equal(provisioning.counts.get(names.logout),1);
 const history=fixture({history:()=>Response.json({message:'Synthetic existing history error'},{status:403})});await assert.rejects(signIn(),error=>error.status===undefined&&error.message==='Synthetic existing history error');assert.equal(history.counts.get(names.logout),1);
});

test('history GET empty array still writes one password hash and accepts minimal empty201 or204',async()=>{
 for(const status of[201,204]){
  const f=fixture({history:({call})=>call.method==='GET'?Response.json([]):new Response(null,{status})});const result=await signIn();assert.equal(result.user.email,input.email);const writes=f.calls.filter(c=>c.path===names.history&&c.method==='POST');assert.equal(writes.length,1);assert.equal(writes[0].headers.get('prefer'),'return=minimal');assert.equal(writes[0].body.user_id,1);assert.match(writes[0].body.password_hash,/^scrypt\$/);assert.equal(f.counts.get(names.logout),undefined);
 }
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {supportAction} from '../dist/modules/support/support.service.js';

const academyUrl='https://claude.ai/artifact/5LAvduq98vxVt4h2sZ6ck1';
test('Academia: todos los roles con sesión válida acceden sin necesitar permisos de administración',async t=>{
 const previousFetch=globalThis.fetch,previous={...process.env};
 t.after(()=>{globalThis.fetch=previousFetch;for(const key of ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY']){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}});
 process.env.SUPABASE_URL='https://academy-test.example';process.env.SUPABASE_ANON_KEY='synthetic-public';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-secret';
 let manage=false,calls=0;
 globalThis.fetch=async(url,request)=>{
  calls++;assert.equal(String(url),'https://academy-test.example/rest/v1/rpc/support_action');
  const headers=new Headers(request.headers);assert.equal(headers.get('apikey'),'synthetic-public');assert.equal(headers.get('Authorization'),'Bearer academy-user');
  assert.deepEqual(JSON.parse(request.body),{p_action:'options',p_payload:{}});
  return Response.json({permissions:{manage}});
 };
 await assert.rejects(supportAction('','academy',{}),e=>e.status===401);assert.equal(calls,0);
 const forged={permissions:{manage:true},isAdmin:true,role:'Administrador',url:'https://untrusted.example'};
 for(const value of [false,true]){manage=value;assert.deepEqual(await supportAction('Bearer academy-user','academy',forged),{title:'Academia Gentia',url:academyUrl});}
 globalThis.fetch=async()=>Response.json({code:'42501'},{status:403});await assert.rejects(supportAction('Bearer academy-user','academy',{}),e=>e.status===403);
});

test('HTTP Academia: 14 roles y administrador acceden; usuarios anónimos o con sesión revocada no acceden', {timeout:45000},async t=>{
 const calls=[],stub=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/rest/v1/rpc/assert_request_access'){res.end(JSON.stringify({allowed:true,roleAccess:{isAdmin:false,grants:[]}}));return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const payload=JSON.parse(Buffer.concat(chunks).toString()||'{}');calls.push({url:req.url,authorization:req.headers.authorization,apikey:req.headers.apikey,payload});
  assert.equal(req.url,'/rest/v1/rpc/support_action');assert.deepEqual(payload,{p_action:'options',p_payload:{}});
  if(req.headers.authorization==='Bearer academy-expired'){res.writeHead(403);res.end(JSON.stringify({code:'42501'}));return;}
  res.end(JSON.stringify({permissions:{manage:req.headers.authorization==='Bearer academy-admin'}}));
 });
 await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{stub.closeAllConnections();stub.close(resolve);}));
 const probe=createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const child=spawn(process.execPath,['dist/server.js'],{windowsHide:true,env:{...process.env,PORT:String(port),DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SUPABASE_URL:`http://127.0.0.1:${stub.address().port}`,SUPABASE_ANON_KEY:'synthetic-public',SUPABASE_SERVICE_ROLE_KEY:'synthetic-secret',AUTH_REQUEST_ACCESS_CACHE_TTL_MS:'0'},stdio:'ignore'});t.after(()=>child.kill());
 let ready=false;for(let n=0;n<100;n++){try{if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
 for(const [token,status]of [['',401],...Array.from({length:14},(_,index)=>['academy-role-'+(index+1),200]),['academy-admin',200],['academy-expired',403]]){
  const r=await fetch(`http://127.0.0.1:${port}/api/support/academy`,{method:'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),'X-Device-Token':'synthetic-academy-device','Content-Type':'application/json'},body:JSON.stringify({isAdmin:true,url:'https://untrusted.example'})});
  assert.equal(r.status,status);const data=await r.json();if(status===200){assert.deepEqual(data,{title:'Academia Gentia',url:academyUrl});assert.equal(r.headers.get('cache-control'),'private, no-store');}else assert.ok(!JSON.stringify(data).includes(academyUrl));
 }
 assert.equal(calls.length,16);assert.ok(calls.every(c=>c.apikey==='synthetic-public'&&c.authorization!=='Bearer synthetic-secret'));
});

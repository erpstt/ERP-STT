import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
import {productionLoadAdminHeaders,productionLoadJsonFetch} from './lib/production-load-http.mjs';

assertIsolatedTestArgs();
const seen=new Map(),pending=new Set();let server,origin;
before(async()=>{
  server=createServer(async(request,response)=>{
    const route=request.url;seen.set(route,(seen.get(route)??0)+1);
    if(route==='/redirect'){
      response.writeHead(307,{Location:origin+'/capture'});response.end();return;
    }
    if(route==='/slow'){
      const timer=setTimeout(()=>{pending.delete(timer);if(!response.destroyed)response.end('{}');},1500);
      pending.add(timer);response.on('close',()=>{clearTimeout(timer);pending.delete(timer);});return;
    }
    if(route==='/empty'){response.writeHead(204);response.end();return;}
    if(route==='/text'){response.end('synthetic text response');return;}
    if(route==='/denied'){response.writeHead(401,{'Content-Type':'application/json'});response.end(JSON.stringify({message:'Synthetic denied'}));return;}
    if(route==='/write-error'){request.resume();response.writeHead(500,{'Content-Type':'application/json'});response.end(JSON.stringify({message:'Synthetic write failure'}));return;}
    if(route==='/echo'){
      let body='';for await(const chunk of request)body+=chunk;
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({method:request.method,body,apiKey:request.headers.apikey??null,authorization:request.headers.authorization??null}));return;
    }
    response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({synthetic:true}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.equal(typeof address,'object');assert.equal(address.address,'127.0.0.1');origin='http://127.0.0.1:'+address.port;
});
after(async()=>{
  for(const timer of pending)clearTimeout(timer);pending.clear();
  if(server){server.closeAllConnections();await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test('modern secret API key is an apikey only, including when an extra Authorization value is supplied',()=>{
  const key='sb_secret_'+'fake';
  const headers=productionLoadAdminHeaders(key,{Authorization:'Bearer synthetic-other','X-Test':'synthetic','Content-Type':'text/plain'});
  assert.equal(headers.get('apikey'),key);assert.equal(headers.has('Authorization'),false);assert.equal(headers.get('Content-Type'),'application/json');assert.equal(headers.get('X-Test'),'synthetic');
});
test('legacy service key retains its established Bearer and apikey protocol and cannot be overridden by extra headers',()=>{
  const headers=productionLoadAdminHeaders('synthetic-legacy',{apikey:'synthetic-other',Authorization:'Bearer synthetic-other'});
  assert.equal(headers.get('apikey'),'synthetic-legacy');assert.equal(headers.get('Authorization'),'Bearer synthetic-legacy');
});
test('actual loopback transport preserves JSON, method, body and modern credential header contract',async()=>{
  const result=await productionLoadJsonFetch(origin+'/echo',{method:'POST',headers:productionLoadAdminHeaders('sb_secret_'+'fake'),body:JSON.stringify({synthetic:true})});
  assert.equal(result.response.status,200);assert.deepEqual(result.data,{method:'POST',body:'{"synthetic":true}',apiKey:'sb_secret_'+'fake',authorization:null});
});
test('non-JSON text and empty204 remain compatible without inventing an authentication success',async()=>{
  assert.equal((await productionLoadJsonFetch(origin+'/text')).data,'synthetic text response');
  const empty=await productionLoadJsonFetch(origin+'/empty');assert.equal(empty.response.status,204);assert.equal(empty.data,null);
});
test('an HTTP authentication failure retains its status and parsed payload for the runtime caller',async()=>{
  const result=await productionLoadJsonFetch(origin+'/denied');assert.equal(result.response.status,401);assert.deepEqual(result.data,{message:'Synthetic denied'});
});
test('redirect307 cannot forward a request body or apikey, even if init requests follow mode',async()=>{
  const captures=seen.get('/capture')??0;
  await assert.rejects(productionLoadJsonFetch(origin+'/redirect',{method:'POST',redirect:'follow',headers:productionLoadAdminHeaders('sb_secret_'+'fake'),body:'synthetic-sensitive-body'}));
  assert.equal(seen.get('/redirect'),1);assert.equal(seen.get('/capture')??0,captures);
});
test('a failed POST is sent once and never automatically retried',async()=>{
  const result=await productionLoadJsonFetch(origin+'/write-error',{method:'POST',body:'synthetic'});
  assert.equal(result.response.status,500);assert.deepEqual(result.data,{message:'Synthetic write failure'});assert.equal(seen.get('/write-error'),1);
});
test('timeout aborts the actual local request and does not wait indefinitely for a body',async()=>{
  const started=Date.now();await assert.rejects(productionLoadJsonFetch(origin+'/slow',{},1000));
  assert.ok(Date.now()-started<10000);assert.equal(seen.get('/slow'),1);
});
test('invalid timeouts fail before dispatch',async()=>{
  for(const value of [0,999,60001,NaN,Infinity,'1000'])await assert.rejects(productionLoadJsonFetch(origin+'/invalid-timeout',{},value),/Tiempo de espera/);
  assert.equal(seen.has('/invalid-timeout'),false);
});

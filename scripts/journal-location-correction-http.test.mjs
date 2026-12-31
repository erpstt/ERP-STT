import assert from'node:assert/strict';import {test}from'node:test';import {createServer}from'node:http';import {spawn}from'node:child_process';
test('HTTP correction routes preserve caller authorization, validate input and retain database admin checks',{timeout:30000},async t=>{
 const calls=[];const stub=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');const role=req.headers.authorization?.replace('Bearer synthetic-location-','');
  if(req.url==='/rest/v1/rpc/assert_request_access'){res.end(JSON.stringify({allowed:true,roleAccess:{isAdmin:role==='admin',grants:[{resourceKey:'accounting:journals',canView:true,canEdit:role==='editor',canCreate:false,canDelete:false}]}}));return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const payload=JSON.parse(Buffer.concat(chunks).toString()||'{}');calls.push({path:req.url,auth:req.headers.authorization,payload});
  if(role!=='admin'){res.writeHead(403);res.end(JSON.stringify({code:'42501',message:'Private database details'}));return;}
  res.end(JSON.stringify({success:true,available:true,journalId:2029,lineId:7474,locationId:5}));
 });await new Promise(r=>stub.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{stub.closeAllConnections();stub.close(r);}));
 const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 const child=spawn(process.execPath,['dist/server.js'],{env:{...process.env,PORT:String(port),DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SUPABASE_URL:'http://127.0.0.1:'+stub.address().port,SUPABASE_ANON_KEY:'synthetic-key',SUPABASE_SERVICE_ROLE_KEY:'synthetic-server-key',AUTH_REQUEST_ACCESS_CACHE_TTL_MS:'0'},stdio:'ignore'});t.after(()=>child.kill());
 const base='http://127.0.0.1:'+port,path='/api/accounting/journal-view/2029/location-correction';let ready=false;for(let i=0;i<80;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(ready);
 const input={lineId:7474,locationId:5,revision:'a'.repeat(32),reason:'Complete the missing location for this historical expense.',acknowledged:true};
 for(const method of['GET','POST'])for(const [role,status]of[['admin',200],['reader',403],['editor',403]]){
  const r=await fetch(base+path,{method,headers:{Authorization:'Bearer synthetic-location-'+role,'X-Device-Token':'synthetic-location-device-token','Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(input)}:{})});assert.equal(r.status,status,role+' '+method);assert.doesNotMatch(await r.text(),/Private database/);
 }
 assert.ok(calls.some(row=>row.path==='/rest/v1/rpc/correct_journal_line_location'&&row.auth==='Bearer synthetic-location-admin'&&row.payload.p_line_id===7474));
 const before=calls.length,r=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer synthetic-location-admin','X-Device-Token':'synthetic-location-device-token','Content-Type':'application/json'},body:JSON.stringify({...input,debit:0})});assert.equal(r.status,400);assert.equal(calls.length,before);
 assert.equal((await fetch(base+path)).status,401);
});

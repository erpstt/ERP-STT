import assert from 'node:assert/strict';
import {test,beforeEach,afterEach,after} from 'node:test';
import {spawn} from 'node:child_process';
import {createServer,request as httpRequest} from 'node:http';
import {mkdir,mkdtemp,realpath,lstat,readdir,rmdir,readFile} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const originalEnvironment=process.env,originalFetch=globalThis.fetch,originalLoad=process.loadEnvFile,environment={};
for(const key of Object.keys(originalEnvironment))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key))environment[key]=originalEnvironment[key];
Object.assign(environment,{SUPABASE_URL:'http://127.0.0.1:9',SUPABASE_ANON_KEY:'fake-public',SUPABASE_PUBLISHABLE_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:'fake-service',NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false'});
process.env={...environment};process.loadEnvFile=()=>{throw Error('No environment files in isolated withholding regression');};
globalThis.fetch=async()=>{throw Error('No provider I/O during isolated module import');};
let access,service;
try{access=await import('../dist/modules/security-catalogs/role-access-matrix.module.js');service=await import('../dist/modules/reports/withholding-report.service.js');}
finally{process.env=originalEnvironment;globalThis.fetch=originalFetch;}
const canary='M03_WITHHOLDING_SYNTHETIC_PRIVATE_CANARY';
const safe=['Revise las fechas y el tipo de tercero.','El reporte supera 20.000 movimientos. Reduzca el período o los filtros.'];
const fallback='Revise los filtros del informe de retenciones.',generic='No fue posible consultar las retenciones.';
const input={dateFrom:'2026-11-01',dateTo:'2026-11-30',partyType:'ALL'},grants=[{resourceKey:'reports:accounting-reports',canView:true,canCreate:false,canEdit:false,canDelete:false},{resourceKey:'reports:withholdings',canView:true,canCreate:false,canEdit:false,canDelete:false}];
let serial=0,unexpected=[];
beforeEach(()=>{process.env={...environment};access.invalidateRoleAccessCaches();unexpected=[];globalThis.fetch=async()=>{unexpected.push('unmocked request');throw Error('Unmocked synthetic request');};});
afterEach(()=>{access.invalidateRoleAccessCaches();process.env=originalEnvironment;globalThis.fetch=originalFetch;assert.deepEqual(unexpected,[]);});
after(()=>{process.loadEnvFile=originalLoad;});
async function actor(allowed=grants){const auth='Bearer fake-withholding-'+ ++serial;await access.primeRoleAccessCache(auth,{isAdmin:false,grants:allowed});return auth;}
function rpc(auth,respond){
 const calls=[];globalThis.fetch=async(url,init={})=>{
  const target=new URL(String(url)),name=target.pathname.slice('/rest/v1/rpc/'.length);assert.equal(target.origin,environment.SUPABASE_URL);assert.ok(['withholding_report_options','run_withholding_report'].includes(name));assert.equal(init.method,'POST');assert.equal(new Headers(init.headers).get('Authorization'),auth);
  const call={name,body:JSON.parse(init.body)};calls.push(call);return respond(call);
 };return calls;
}
function failure(status,message){return error=>{assert.ok(error instanceof Error);assert.equal(error.status,status);assert.equal(error.message,message);for(const value of[error.message,error.stack,JSON.stringify(error)])assert.equal(String(value).includes(canary),false);for(const key of['cause','details','hint','payload','data','code'])assert.equal(error[key],undefined);return true;};}
const denied=message=>Response.json({code:'22023',message,details:canary,hint:canary},{status:400});
const sample=()=>({company:'Synthetic withholding company',localCurrency:'USD',dateFrom:input.dateFrom,dateTo:input.dateTo,rows:[{party_type:'Proveedor',tax_type:'Income',tax_code:'SYN-TAX',currency:'USD',base_amount:'100',rate_percentage:'5',withholding_amount:'5',exchange_rate:'1',local_amount:'5',date:'2026-11-01'},{party_type:'Cliente',tax_type:'Income',tax_code:'SYN-TAX',currency:'USD',base_amount:'50',rate_percentage:'5',withholding_amount:'2.5',exchange_rate:'1',local_amount:'2.5',date:'2026-11-02'}]});
test('two trusted22023 messages are exact current SQL validations and remain public',async()=>{
 const sql=await readFile(new URL('../supabase/migrations/20261201060000_withholding_report.sql',import.meta.url),'utf8');
 for(const message of safe){assert.ok(sql.includes("message='"+message+"'"));const auth=await actor(),calls=rpc(auth,()=>denied(message));await assert.rejects(service.runWithholdingReport(auth,input),failure(400,message));assert.equal(calls.length,1);}
});
test('unknown22023 SQL and HTML text cannot become a declared public message',async()=>{
 for(const message of[canary,'SELECT private_table '+canary,'<html>private '+canary+'</html>',{private:canary},null,'']){
  const auth=await actor(),calls=rpc(auth,()=>denied(message));await assert.rejects(service.withholdingReportOptions(auth),failure(400,fallback));assert.equal(calls.length,1);
 }
});
test('trusted prefixes with appended data, whitespace or newline are not an allowlist match',async()=>{
 for(const trusted of safe)for(const message of[trusted+canary,trusted+' '+canary,trusted+'\n'+canary,' '+trusted,trusted+' ']){
  const auth=await actor();rpc(auth,()=>denied(message));await assert.rejects(service.runWithholdingReport(auth,input),failure(400,fallback));
 }
});
test('other provider error codes retain their original fixed500 contract',async()=>{
 for(const code of['XX000','42501','P0001',null]){
  const auth=await actor();rpc(auth,()=>Response.json({code,message:canary,details:canary,hint:canary},{status:500}));await assert.rejects(service.withholdingReportOptions(auth),failure(500,generic));
 }
});
test('HTTP401 and403 still use the shared fixed report-access messages',async()=>{
 for(const[status,message]of[[401,'Debe iniciar sesión.'],[403,'El rol activo no puede consultar este informe.']]){
  const auth=await actor();rpc(auth,()=>Response.json({code:'22023',message:canary},{status}));await assert.rejects(service.withholdingReportOptions(auth),failure(status,message));
 }
});
test('missing or incomplete permissions and positive client filter validation run before RPC',async()=>{
 await assert.rejects(service.runWithholdingReport('',input),failure(401,'Debe iniciar sesión.'));
 const deniedAuth=await actor(grants.slice(0,1));await assert.rejects(service.withholdingReportOptions(deniedAuth),error=>error.status===403);
 const auth=await actor(),calls=rpc(auth,()=>{throw Error('Invalid client values must not reach RPC');});
 for(const payload of[{...input,dateFrom:'2026-02-30'},{...input,dateFrom:'2026-12-01'},{...input,partyType:'Private type'}])await assert.rejects(service.runWithholdingReport(auth,payload),failure(400,safe[0]));
 for(const field of['taxTypeId','taxCodeId','currencyId'])await assert.rejects(service.runWithholdingReport(auth,{...input,[field]:'bad'}),failure(400,'Seleccione filtros válidos.'));
 assert.equal(calls.length,0);
});
test('valid options and report success preserve payload, numeric summaries and request filters',async()=>{
 const auth=await actor(),options={company:'Synthetic',types:[{id:1,name:'Income'}]},calls=rpc(auth,call=>Response.json(call.name==='withholding_report_options'?options:sample()));
 assert.deepEqual(await service.withholdingReportOptions(auth),options);const result=await service.runWithholdingReport(auth,input);
 assert.equal(result.company,'Synthetic withholding company');assert.equal(result.rows.length,2);assert.equal(result.supplierTotal,5);assert.equal(result.customerTotal,2.5);assert.equal(result.summary.length,2);assert.equal(typeof result.rows[0].base_amount,'number');
 assert.deepEqual(calls,[{name:'withholding_report_options',body:{}},{name:'run_withholding_report',body:{p:input}}]);
});
test('valid Excel export still produces the actual workbook without invoking PDF or a provider beyond report RPC',async()=>{
 const auth=await actor(),calls=rpc(auth,()=>Response.json(sample())),file=await service.exportWithholdingExcel(auth,input);
 assert.equal(file.fileName,'retenciones_2026-11-01_2026-11-30.xlsx');assert.equal(file.mimeType,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');assert.ok(Buffer.isBuffer(file.buffer));assert.equal(file.buffer.subarray(0,2).toString(),'PK');assert.equal(calls.length,1);
});
async function stop(child){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 const done=new Promise(resolve=>child.once('exit',resolve));child.kill();
 await Promise.race([done,new Promise(resolve=>setTimeout(resolve,3000))]);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await done;}assert.ok(child.exitCode!==null||child.signalCode!==null);
}
async function close(server){if(!server)return;server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
test('real HTTP router never serializes arbitrary withholding provider text and retains its public contract',{timeout:60000},async t=>{
 const workspace=await realpath(fileURLToPath(new URL('../',import.meta.url))),base=join(workspace,'.local-tools');
 try{const info=await lstat(base);assert.ok(info.isDirectory()&&!info.isSymbolicLink());}catch(error){if(error.code!=='ENOENT')throw error;await mkdir(base);}
 assert.equal(await realpath(base),base);const cwd=await realpath(await mkdtemp(join(base,'m03-withholding-http-')));assert.equal(dirname(cwd),base);assert.ok(basename(cwd).startsWith('m03-withholding-http-'));assert.deepEqual(await readdir(cwd),[]);
 let child,upstream,stdout='',stderr='',mode={status:400,body:{code:'22023',message:canary,details:canary,hint:canary}};const calls=[],bad=[];
 t.after(async()=>{await stop(child);await close(upstream);assert.equal(await realpath(base),base);assert.equal(await realpath(cwd),cwd);assert.ok(!(await lstat(cwd)).isSymbolicLink());assert.deepEqual(await readdir(cwd),[]);await rmdir(cwd);});
 upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);res.setHeader('Content-Type','application/json');calls.push(req.url);
  if(req.url==='/rest/v1/rpc/assert_request_access'){
   if(req.headers.authorization==='Bearer fake-invalid'){res.writeHead(401);res.end(JSON.stringify({message:canary}));return;}
   res.end(JSON.stringify({allowed:true,roleAccess:{isAdmin:false,grants:req.headers.authorization==='Bearer fake-denied'?grants.slice(0,1):grants}}));return;
  }
  if(['/rest/v1/rpc/withholding_report_options','/rest/v1/rpc/run_withholding_report'].includes(req.url)){res.writeHead(mode.status);res.end(JSON.stringify(mode.body));return;}
  bad.push(req.url);res.writeHead(500);res.end('{}');
 });
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
 const reservation=createServer();await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
 const env={...environment,SUPABASE_URL:'http://127.0.0.1:'+upstream.address().port,PORT:String(port),APP_BASE_URL:'http://127.0.0.1:'+port,AUTH_REQUEST_ACCESS_CACHE_TTL_MS:'0',TURNSTILE_ENABLED:'false'};
 child=spawn(process.execPath,['--import',new URL('./fixtures/withholding-error-http-isolation.mjs',import.meta.url).href,join(workspace,'dist/server.js')],{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',chunk=>{stdout=(stdout+chunk).slice(-64000);});child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-64000);});let startError;child.once('error',error=>{startError=error;});
 function request(path,{method='GET',payload,auth='fake-valid'}={}){
  const bytes=Buffer.from(JSON.stringify(payload??{})),body=method!=='GET';
  return new Promise((resolve,reject)=>{const req=httpRequest({hostname:'127.0.0.1',port,path,method,agent:false,headers:{Origin:'http://127.0.0.1:'+port,...(auth?{Authorization:'Bearer '+auth,'X-Device-Token':'fake-device-token-with-enough-entropy'}:{}),...(body?{'Content-Type':'application/json','Content-Length':bytes.length}:{})}},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);res.on('end',()=>{const buffer=Buffer.concat(chunks),text=buffer.toString();resolve({status:res.statusCode,headers:res.headers,text,buffer,json:()=>JSON.parse(text)});});});req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('Synthetic router request timeout')));req.end(body?bytes:undefined);});
 }
 let ready=false;for(let i=0;i<120;i++){if(startError)throw startError;if(child.exitCode!==null)break;try{if((await request('/api/health',{auth:null})).status===200){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,50));}
 assert.ok(ready,'Isolated real router must start: '+stderr.replaceAll(canary,'[CANARY]').slice(-1200));
 function publicFailure(result,status,message){assert.equal(result.status,status);assert.deepEqual(result.json(),{error:{message,status}});assert.equal(result.text.includes(canary),false);}
 const routes=[['/api/reports/withholdings/options','GET'],['/api/reports/withholdings/run','POST'],['/api/reports/withholdings/excel','POST']];
 await t.test('all three public routes redact unknown22023 and appended trusted prefixes',async()=>{
  for(const message of[canary,'SELECT private '+canary,'<html>'+canary+'</html>',...safe.map(message=>message+' '+canary)]){mode={status:400,body:{code:'22023',message,details:canary,hint:canary}};for(const[path,method]of routes)publicFailure(await request(path,{method,payload:input}),400,fallback);}
 });
 await t.test('the two exact SQL validations remain meaningful public400 responses',async()=>{
  for(const message of safe){mode={status:400,body:{code:'22023',message,details:canary,hint:canary}};publicFailure(await request('/api/reports/withholdings/run',{method:'POST',payload:input}),400,message);}
 });
 await t.test('other RPC failures retain fixed500 and upstream401/403 retain authentication semantics',async()=>{
  mode={status:500,body:{code:'XX000',message:canary,details:canary}};publicFailure(await request('/api/reports/withholdings/options'),500,generic);
  for(const[status,message]of[[401,'Debe iniciar sesión.'],[403,'El rol activo no puede consultar este informe.']]){mode={status,body:{code:'22023',message:canary}};publicFailure(await request('/api/reports/withholdings/options'),status,message);}
 });
 await t.test('permission and client-validation failures occur before report RPC',async()=>{
  const before=calls.filter(path=>path.includes('withholding')).length;assert.equal((await request('/api/reports/withholdings/options',{auth:null})).status,401);assert.equal((await request('/api/reports/withholdings/options',{auth:'fake-denied'})).status,403);
  publicFailure(await request('/api/reports/withholdings/run',{method:'POST',payload:{...input,dateFrom:'2026-02-30'}}),400,safe[0]);assert.equal(calls.filter(path=>path.includes('withholding')).length,before);
 });
 await t.test('valid report JSON and real Excel download still succeed',async()=>{
  mode={status:200,body:sample()};const result=await request('/api/reports/withholdings/run',{method:'POST',payload:input});assert.equal(result.status,200);assert.equal(result.json().supplierTotal,5);assert.equal(result.json().customerTotal,2.5);
  const excel=await request('/api/reports/withholdings/excel',{method:'POST',payload:input});assert.equal(excel.status,200);assert.match(excel.headers['content-type'],/spreadsheetml/);assert.equal(excel.buffer.subarray(0,2).toString(),'PK');assert.match(excel.headers['content-disposition'],/retenciones_2026-11-01_2026-11-30.xlsx/);
 });
 await t.test('provider canaries never enter router logs and no unexpected network capability was used',async()=>{
  assert.equal(stdout.includes(canary),false);assert.equal(stderr.includes(canary),false);assert.doesNotMatch(stderr,/M03_WITHHOLDING_BLOCKED:/);assert.deepEqual(bad,[]);assert.equal((await request('/api/health',{auth:null})).status,200);assert.deepEqual(await readdir(cwd),[]);
 });
});

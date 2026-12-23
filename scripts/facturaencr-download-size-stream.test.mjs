import assert from 'node:assert/strict';
import {test,after} from 'node:test';

if(process.argv.length!==2){process.stderr.write('Isolated Facturaencr download tests accept no arguments.\n');process.exit(2);}
const originalEnvironment=process.env,originalFetch=globalThis.fetch,originalTimeout=AbortSignal.timeout;
const osEnvironment={};for(const key of Object.keys(originalEnvironment))if(/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP)$/i.test(key))osEnvironment[key]=originalEnvironment[key];
const fixtureEnvironment={...osEnvironment,NODE_ENV:'test',DISABLE_BACKGROUND_JOBS:'true',EMAIL_NOTIFICATIONS_ENABLED:'false',SMTP_ENABLED:'false',SUPABASE_URL:'https://m10-provider-db.invalid',SUPABASE_ANON_KEY:'test-key-0000000000000000',SUPABASE_SERVICE_ROLE_KEY:'test-key-1111111111111111',FACTURAENCR_SANDBOX_24_API_KEY:'test-key-2222222222222222',FACTURAENCR_SANDBOX_24_API_SECRET:'test-secret-3333333333333333'};
process.env={...fixtureEnvironment};
globalThis.fetch=async()=>{throw Error('Unexpected import-time fixture fetch');};
const {electronicInvoicing}=await import('../dist/modules/electronic-invoicing/facturaencr.service.js');
after(()=>{process.env=originalEnvironment;globalThis.fetch=originalFetch;AbortSignal.timeout=originalTimeout;});
const limit=15*1024*1024,privateDetail='M10-SYNTHETIC-PRIVATE-UPSTREAM-DETAIL',authorization='Bearer m10-synthetic-user';
const documentId='11111111-1111-4111-8111-111111111111',providerId='m10-synthetic-document',reference='506'+'1'.repeat(47),issueDate='2026-12-08T12:12:20-06:00';
const referenceXml=Buffer.from('<FacturaElectronica><Clave>'+reference+'</Clave><FechaEmision>'+issueDate+'</FechaEmision></FacturaElectronica>');
const referenceSource={id:72,revision:'101',actor:4,kind:'credit',number:'NC-SYNTHETIC',subsidiary_id:24,date:'2026-12-08',total:113,currency:'CRC',functionalCurrency:'CRC',company:{emisorLegalId:'3101000000',codigoActividad:'6201.0'},party:{nombre:'Cliente sintético',tipoIdentificacion:'02',numeroIdentificacion:'3101000001'},lines:[{cantidad:1,precioUnitario:100,detalle:'Servicio sintético',tarifa:13,impuestoERP:13,producto:{codigoCabys:'8314300000000',unidadMedida:'Sp'},impuesto:{codigo:'01',codigoTarifa:'08'}}],related:[{type:'04',date:'2026-12-08',key:reference,originalSale:{condicionVenta:'02',plazoCredito:'30',medioPago:[{tipo:'04',monto:226}],total:226}}],draft:{referencia:[{tipoDocumento:'04',numero:reference,fechaEmision:'2026-12-08T00:00:00-06:00'}]}};
let unexpected=[];
function unit(name,work){test(name,{concurrency:false,timeout:10000},async t=>{
 process.env={...fixtureEnvironment};unexpected=[];globalThis.fetch=async()=>{unexpected.push('unconfigured fetch');throw Error('Unexpected fixture fetch');};AbortSignal.timeout=originalTimeout;
 t.after(()=>{globalThis.fetch=async()=>{throw Error('Unexpected between-test fixture fetch');};AbortSignal.timeout=originalTimeout;assert.deepEqual(unexpected,[],'Every fetch must match the explicit synthetic allowlist');});
 await work(t);
});}
function safe(error,status=502){assert.equal(error.status,status);assert.equal(error.cause,undefined);assert.ok(!String(error.message).includes(privateDetail));assert.ok(!String(error.stack).includes(privateDetail));return true;}
function mock({download,referenceDownload,context}={}){
 const calls=[],binary=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(input instanceof Request?input.url:String(input)),method=init.method??'GET';
  const call={origin:url.origin,path:url.pathname,method,signal:init.signal,redirect:init.redirect};calls.push(call);
  const headers=new Headers(init.headers);
  if(url.origin==='https://m10-provider-db.invalid'&&url.pathname==='/rest/v1/rpc/gentia_fe_cr_context'&&method==='POST'){
   assert.equal(headers.get('authorization'),authorization);const payload=JSON.parse(String(init.body));
   if(context)return context(payload);
   assert.ok(['document','source'].includes(payload.p_action),'Only synthetic document/source context is permitted');
   return Response.json(payload.p_action==='document'?{sid:24,providerId}:referenceSource);
  }
  if(url.origin==='https://m10-provider-db.invalid'&&url.pathname==='/rest/v1/rpc/gentia_fe_cr_transaction_documents'&&method==='POST'){
   assert.equal(headers.get('authorization'),authorization);assert.deepEqual(JSON.parse(String(init.body)),{p_kind:'credit',p_id:72,p_original:true});return Response.json({detalle:[]});
  }
  if(url.origin==='https://m10-provider-db.invalid'&&url.pathname==='/rest/v1/rpc/gentia_fe_cr_vault_credentials'&&method==='POST'){
   assert.equal(headers.get('authorization'),'Bearer m10-synthetic-service');assert.deepEqual(JSON.parse(String(init.body)),{p_subsidiary_id:24});return Response.json({key:'test-key-2222222222222222',secret:'test-secret-3333333333333333'});
  }
  if(url.origin==='https://api.facturaencr.com'&&method==='GET'&&url.pathname==='/v2/efactura/documents/clave/'+reference){assert.equal(init.redirect,'error');return Response.json({clave:reference,documentId:'m10-reference-document',environment:'sandbox',status:'accepted',currency:'CRC',credito:{saldo:226}});}
  const direct=url.origin==='https://api.facturaencr.com'&&['pdf','xml','xml-respuesta'].some(kind=>url.pathname==='/v2/efactura/documents/'+providerId+'/'+kind);
  const referenced=url.origin==='https://api.facturaencr.com'&&url.pathname==='/v2/efactura/documents/m10-reference-document/xml';
  if((direct||referenced)&&method==='GET'){
   assert.equal(init.redirect,'error');assert.equal(headers.get('X-API-Key'),'test-key-2222222222222222');assert.equal(headers.get('X-API-Secret'),'test-secret-3333333333333333');assert.ok(init.signal instanceof AbortSignal);binary.push(call);
   const responder=referenced?referenceDownload:download;assert.equal(typeof responder,'function');return responder(call);
  }
  unexpected.push(url.origin+url.pathname+' '+method);throw Error('Unexpected fixture URL');
 };
 return{calls,binary};
}
function response({chunks=[],next,status=200,mime='application/pdf',declared,cancel='resolve',readError}={}){
 let reads=0,cancels=0,releases=0,acquires=0;const headers=new Headers({'Content-Type':mime});if(declared!==undefined)headers.set('Content-Length',declared);
 const cancelNow=()=>{cancels++;if(cancel==='throw')throw Error(privateDetail);if(cancel==='reject')return Promise.reject(Error(privateDetail));if(cancel==='pending')return new Promise(()=>{});return Promise.resolve();};
 const reader={read(){reads++;if(readError&&reads===2)return Promise.reject(Error(privateDetail));if(next)return next(reads);const chunk=chunks[reads-1];return Promise.resolve(chunk===undefined?{done:true,value:undefined}:{done:false,value:chunk});},cancel:cancelNow,releaseLock(){releases++;}};
 return{reply:{ok:status>=200&&status<300,status,headers,body:{getReader(){acquires++;return reader;},cancel:cancelNow},arrayBuffer(){throw Error('Whole-body buffering must never be used');}},stats:()=>({reads,cancels,releases,acquires})};
}
function repeated({extra=true,declared,cancel='resolve'}={}){const chunk=Buffer.alloc(1024*1024,0xa5);return response({declared,cancel,next:read=>Promise.resolve(read<=15?{done:false,value:chunk}:read===16&&extra?{done:false,value:Buffer.from([0xa5])}:read===17&&extra?{done:false,value:chunk}:{done:true,value:undefined})});}
const download=kind=>electronicInvoicing(authorization,kind,{kind:'sale',id:documentId});
const preview=()=>electronicInvoicing(authorization,'preview',{kind:'credit',id:72,type:'03'});

unit('PDF XML and XML-response downloads preserve exact bytes and context-before-provider order',async()=>{
 for(const kind of['pdf','xml','xml-respuesta']){
  const bytes=Buffer.from(kind==='pdf'?'%PDF-synthetic\u0000bytes':'<synthetic>opaque\r\nbytes</synthetic>'),f=response({mime:kind==='pdf'?'application/pdf':'application/xml; charset=utf-8',chunks:[bytes.subarray(0,3),bytes.subarray(3)],declared:String(bytes.length)}),requests=mock({download:()=>f.reply});
  const result=await download(kind);assert.deepEqual(result.data,bytes);assert.equal(result.mime,kind==='pdf'?'application/pdf':'application/xml');assert.equal(result.name,'comprobante-'+documentId+'.'+(kind==='pdf'?'pdf':'xml'));assert.equal(requests.calls[0].path,'/rest/v1/rpc/gentia_fe_cr_context');assert.equal(requests.binary.length,1);assert.deepEqual(f.stats(),{reads:3,cancels:0,releases:1,acquires:1});
 }
});
unit('an exact 15MiB body succeeds without increasing the configured file limit',async()=>{
 const f=repeated({extra:false,declared:String(limit)});mock({download:()=>f.reply});const result=await download('pdf');assert.equal(result.data.length,limit);assert.equal(result.data.every(byte=>byte===0xa5),true);assert.deepEqual(f.stats(),{reads:16,cancels:0,releases:1,acquires:1});
});
unit('missing understated zero and nonnumeric lengths cannot hide a streaming overrun before EOF',async()=>{
 for(const declared of[undefined,'0','12','not-a-number']){const f=repeated({declared});mock({download:()=>f.reply});await assert.rejects(download('pdf'),e=>safe(e)&&e.message==='El archivo supera el límite de descarga.');assert.deepEqual(f.stats(),{reads:16,cancels:1,releases:1,acquires:1});}
});
unit('an oversized declared length rejects and cancels without acquiring or reading the body',async()=>{
 for(const cancel of['resolve','pending','reject','throw']){const f=response({declared:String(limit+1),cancel});mock({download:()=>f.reply});await assert.rejects(download('pdf'),e=>safe(e)&&e.message==='El archivo supera el límite de descarga.');assert.deepEqual(f.stats(),{reads:0,cancels:1,releases:0,acquires:0});}
});
unit('a single oversized chunk is rejected before copying or reading the next chunk',async()=>{
 const f=response({chunks:[Buffer.alloc(limit+1),Buffer.from('never read')],cancel:'pending'});mock({download:()=>f.reply});await assert.rejects(download('pdf'),e=>safe(e)&&e.message==='El archivo supera el límite de descarga.');assert.deepEqual(f.stats(),{reads:1,cancels:1,releases:1,acquires:1});
});
unit('HTTP and MIME rejection cancel without consuming the provider response',async()=>{
 for(const status of[404,409,500]){const f=response({status,cancel:'reject'});mock({download:()=>f.reply});await assert.rejects(download('pdf'),e=>safe(e,status===409?409:502));assert.deepEqual(f.stats(),{reads:0,cancels:1,releases:0,acquires:0});}
 const f=response({mime:'text/plain',cancel:'throw'});mock({download:()=>f.reply});await assert.rejects(download('xml'),e=>safe(e)&&e.message==='El proveedor devolvió un formato inesperado.');assert.equal(f.stats().reads,0);assert.equal(f.stats().cancels,1);
});
unit('the same 15-second signal aborts an ignored pending read without awaiting provider cancellation',async()=>{
 const controller=new AbortController(),deadlines=[];AbortSignal.timeout=milliseconds=>{if(milliseconds===15000){deadlines.push(milliseconds);return controller.signal;}return originalTimeout(milliseconds);};
 const f=response({cancel:'pending',next:()=>{queueMicrotask(()=>controller.abort(Error(privateDetail)));return new Promise(()=>{});}}),requests=mock({download:()=>f.reply});
 await assert.rejects(download('pdf'),e=>safe(e)&&e.message==='No fue posible descargar el archivo de FacturaenCR.');assert.deepEqual(deadlines,[15000]);assert.equal(requests.binary[0].signal,controller.signal);assert.equal(controller.signal.aborted,true);assert.deepEqual(f.stats(),{reads:1,cancels:1,releases:1,acquires:1});
});
unit('provider read failures are sanitized and release the reader despite cancellation failure',async()=>{
 for(const cancel of['reject','throw']){const f=response({chunks:[Buffer.from('%PDF-prefix')],readError:true,cancel});mock({download:()=>f.reply});await assert.rejects(download('pdf'),e=>safe(e)&&e.message==='No fue posible descargar el archivo de FacturaenCR.');assert.deepEqual(f.stats(),{reads:2,cancels:1,releases:1,acquires:1});}
});
unit('a binary fetch exception is sanitized before a response reader is acquired',async()=>{
 const requests=mock({download:()=>{throw Error(privateDetail);}});await assert.rejects(download('xml'),e=>safe(e)&&e.message==='No fue posible descargar el archivo de FacturaenCR.');assert.equal(requests.binary.length,1);
});
unit('reference preview retains ordinary XML bytes and its existing date fallback contract',async()=>{
 const f=response({mime:'application/xml; charset=utf-8',chunks:[referenceXml.subarray(0,11),referenceXml.subarray(11)]});mock({referenceDownload:()=>f.reply});const result=await preview();assert.equal(result.referenceIssue,undefined);assert.equal(result.payload.referencia[0].fechaEmision,issueDate);assert.deepEqual(f.stats(),{reads:3,cancels:0,releases:1,acquires:1});
});
unit('reference HTTP MIME and oversized-header rejection cancel and preserve the nonfatal fallback',async()=>{
 for(const options of[{status:503},{mime:'text/plain'},{declared:String(limit+1)}]){const f=response({mime:'application/xml',cancel:'pending',...options});mock({referenceDownload:()=>f.reply});const result=await preview();assert.match(result.referenceIssue,/no se pudo verificar|No se pudo verificar/);assert.deepEqual(f.stats(),{reads:0,cancels:1,releases:0,acquires:0});}
});
unit('reference overrun and provider failure retain fallback without returning partial XML',async()=>{
 const chunk=Buffer.alloc(1024*1024,0x61),f=response({mime:'application/xml',next:read=>Promise.resolve({done:false,value:read<=15?chunk:Buffer.from([0x61])})});mock({referenceDownload:()=>f.reply});const overrun=await preview();assert.match(overrun.referenceIssue,/No se pudo verificar/);assert.deepEqual(f.stats(),{reads:16,cancels:1,releases:1,acquires:1});
 mock({referenceDownload:()=>{throw Error(privateDetail);}});const unavailable=await preview();assert.match(unavailable.referenceIssue,/No se pudo verificar/);assert.ok(!JSON.stringify(unavailable).includes(privateDetail));
});
unit('denied or missing document context prevents any provider binary request',async()=>{
 for(const context of[()=>Response.json({message:'Synthetic context denied'},{status:403}),()=>Response.json(null)]){const requests=mock({context,download:()=>{throw Error('Provider must not run');}});await assert.rejects(download('pdf'));assert.equal(requests.binary.length,0);assert.equal(requests.calls.some(call=>call.origin==='https://api.facturaencr.com'),false);}
});

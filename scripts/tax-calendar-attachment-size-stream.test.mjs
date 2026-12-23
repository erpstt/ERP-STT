import assert from 'node:assert/strict';
import {test,before,beforeEach,afterEach,after} from 'node:test';
import {getEventListeners} from 'node:events';
import {isolatedTaxCalendarStorageRuntime,syntheticStorageAuthorization as authorization,syntheticStoragePdf as pdf,syntheticEventId as eventId} from './fixtures/isolated-tax-calendar-storage-runtime.mjs';

assert.deepEqual(process.argv.slice(2), [], 'This isolated test accepts no credentials or destinations');
const MAX_BYTES=5*1024*1024;
const privateDetail='SYNTHETIC-M10-PRIVATE-STORAGE-DETAIL';
let runtime,calendar,roles;
before(async()=>{
 runtime=await isolatedTaxCalendarStorageRuntime();
 calendar=await import('../dist/modules/tax-calendar/tax-calendar.service.js');
 roles=await import('../dist/modules/security-catalogs/role-access-matrix.module.js');
});
beforeEach(()=>{runtime.reset();roles.invalidateRoleAccessCaches();});
afterEach(()=>{runtime.assertClean();roles.invalidateRoleAccessCaches();});
after(async()=>{if(runtime)await runtime.close();});
const grant=view=>({resourceKey:'tax:tax-calendar',canView:view,canCreate:false,canEdit:false,canDelete:false});
function seed(name='synthetic.pdf',mimeType='application/pdf'){
 const storagePath='2/'+eventId+'/'+name;
 runtime.events.set(eventId,{id:eventId,subsidiaryId:'2',file:{name,mimeType,size:pdf.length,storagePath}});
 return storagePath;
}
function safe(error){
 assert.ok(!String(error.message).includes(privateDetail));assert.ok(!String(error.stack).includes(privateDetail));assert.equal(error.cause,undefined);return true;
}
async function bounded(promise){
 let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Synthetic test deadline exceeded')),1500);})]);}finally{clearTimeout(timer);}
}
function download({sizes=[],chunks,declaredLength,status=200,cancelMode='resolve',errorAt,stalled=false}={}){
 const state={pulls:0,readCalls:0,readerGets:0,readerCancelCalls:0,bodyCancelCalls:0,sourceCancelCalls:0,releaseCalls:0,arrayBufferCalls:0,deliveredBytes:0,eof:false};
 let index=0,begin;
 const started=new Promise(resolve=>{begin=resolve;});
 const stream=new ReadableStream({
  pull(controller){
   state.pulls++;begin();if(stalled)return new Promise(()=>{});
   if(index===errorAt){controller.error(Error(privateDetail));return;}
   const count=chunks?.length??sizes.length;
   if(index>=count){state.eof=true;controller.close();return;}
   const bytes=chunks?chunks[index]:Buffer.alloc(sizes[index],65);
   if(!chunks&&index===0&&bytes.length>=5)bytes.set(Buffer.from('%PDF-'));
   index++;state.deliveredBytes+=bytes.byteLength;controller.enqueue(bytes);
  },
  cancel(){state.sourceCancelCalls++;if(cancelMode==='hang')return new Promise(()=>{});if(cancelMode==='reject')return Promise.reject(Error(privateDetail));}
 },{highWaterMark:0});
 const nativeGetReader=stream.getReader.bind(stream),nativeBodyCancel=stream.cancel.bind(stream);
 stream.getReader=(...args)=>{
  state.readerGets++;const reader=nativeGetReader(...args),read=reader.read.bind(reader),cancel=reader.cancel.bind(reader),release=reader.releaseLock.bind(reader);
  reader.read=()=>{state.readCalls++;return read();};reader.cancel=(...args)=>{state.readerCancelCalls++;return cancel(...args);};reader.releaseLock=()=>{state.releaseCalls++;return release();};return reader;
 };
 stream.cancel=(...args)=>{state.bodyCancelCalls++;if(cancelMode==='throw')throw Error(privateDetail);return nativeBodyCancel(...args);};
 const headers=declaredLength===undefined?{}:{'Content-Length':String(declaredLength)};
 const response=new Response(stream,{status,headers});
 response.arrayBuffer=async()=>{state.arrayBufferCalls++;throw Error('Unbounded arrayBuffer consumption is forbidden');};
 return{state,response,started};
}
function respondWith(probe){seed();runtime.configure({respond:request=>request.kind==='download'?probe.response:undefined});}

test('missing understated and malformed Content-Length stop at the first over-limit chunk without consuming tail or EOF',async()=>{
 for(const declaredLength of[undefined,'0','1','not-a-length']){
  const probe=download({sizes:Array(8).fill(1024*1024),declaredLength});respondWith(probe);
  await assert.rejects(bounded(calendar.taxCalendarDocument(authorization,eventId)),error=>{safe(error);assert.match(error.message,/límite permitido/);return true;});
  assert.equal(probe.state.readCalls,6);assert.equal(probe.state.deliveredBytes,6*1024*1024);assert.equal(probe.state.eof,false);assert.equal(probe.state.readerCancelCalls,1);assert.equal(probe.state.sourceCancelCalls,1);assert.equal(probe.state.releaseCalls,1);assert.equal(probe.state.arrayBufferCalls,0);assert.equal(probe.response.body.locked,false);
 }
});

test('one oversized chunk is rejected before copying it and no later chunk is requested',async()=>{
 const probe=download({sizes:[MAX_BYTES+1,1024]});respondWith(probe);
 await assert.rejects(bounded(calendar.taxCalendarDocument(authorization,eventId)),/límite permitido/);
 assert.equal(probe.state.readCalls,1);assert.equal(probe.state.sourceCancelCalls,1);assert.equal(probe.state.eof,false);assert.equal(probe.state.arrayBufferCalls,0);assert.equal(probe.state.releaseCalls,1);
 const finalByte=download({sizes:[MAX_BYTES,1,1024]});respondWith(finalByte);
 await assert.rejects(bounded(calendar.taxCalendarDocument(authorization,eventId)),/límite permitido/);
 assert.equal(finalByte.state.readCalls,2);assert.equal(finalByte.state.deliveredBytes,MAX_BYTES+1);assert.equal(finalByte.state.sourceCancelCalls,1);assert.equal(finalByte.state.eof,false);
});

test('an exact five-MiB PDF remains valid with bounded retained buffer capacity and no cancellation',async t=>{
 let storageSignal;const dispatch=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(input,init)=>{if(String(input).includes('/storage/'))storageSignal=init.signal;return dispatch(input,init);});
 const probe=download({sizes:Array(5).fill(1024*1024),declaredLength:MAX_BYTES});respondWith(probe);
 const result=await calendar.taxCalendarDocument(authorization,eventId);
 assert.equal(result.bytes.length,MAX_BYTES);assert.equal(result.bytes.subarray(0,5).toString('ascii'),'%PDF-');assert.ok(result.bytes.buffer.byteLength<=MAX_BYTES);assert.equal(result.mimeType,'application/pdf');assert.equal(result.fileName,'synthetic.pdf');
 assert.equal(probe.state.readCalls,6);assert.equal(probe.state.eof,true);assert.equal(probe.state.sourceCancelCalls,0);assert.equal(probe.state.releaseCalls,1);assert.equal(probe.state.arrayBufferCalls,0);
 assert.ok(storageSignal instanceof AbortSignal);assert.equal(getEventListeners(storageSignal,'abort').length,0);
});

test('PDF JPEG and PNG signatures split across chunks retain the legitimate download contract',async()=>{
 for(const[name,mimeType,bytes]of[['synthetic.pdf','application/pdf',pdf],['synthetic.jpg','image/jpeg',Buffer.from([255,216,255,0])],['synthetic.png','image/png',Buffer.from([137,80,78,71,13,10,26,10])]]){
  seed(name,mimeType);const probe=download({chunks:[...bytes].map(value=>Uint8Array.of(value))});runtime.configure({respond:request=>request.kind==='download'?probe.response:undefined});
  assert.deepEqual(await calendar.taxCalendarDocument(authorization,eventId),{bytes,mimeType,fileName:name});assert.equal(probe.state.eof,true);assert.equal(probe.state.arrayBufferCalls,0);assert.equal(probe.state.releaseCalls,1);
 }
});

test('oversized declared length cancels without acquiring a reader even when cancellation rejects hangs or throws',async()=>{
 for(const cancelMode of['resolve','reject','hang','throw']){
  const probe=download({sizes:[32],declaredLength:MAX_BYTES+1,cancelMode});respondWith(probe);
  await assert.rejects(bounded(calendar.taxCalendarDocument(authorization,eventId)),error=>{safe(error);assert.match(error.message,/límite permitido/);return true;});
  assert.equal(probe.state.bodyCancelCalls,1);assert.equal(probe.state.readerGets,0);assert.equal(probe.state.readCalls,0);assert.equal(probe.state.pulls,0);assert.equal(probe.state.arrayBufferCalls,0);
 }
 const {readBoundedBinaryResponse}=await import('../dist/shared/bounded-binary-response.js');
 for(const maxBytes of[0,-1,NaN,Infinity,1.5]){
  const probe=download({sizes:[32]});
  await assert.rejects(readBoundedBinaryResponse(probe.response,{maxBytes,signal:new AbortController().signal,limitMessage:'Synthetic limit',readErrorMessage:'Synthetic invalid limit'}),/Synthetic invalid limit/);
  assert.equal(probe.state.bodyCancelCalls,1);assert.equal(probe.state.readerGets,0);assert.equal(probe.state.pulls,0);
 }
});

test('404 and failed download responses cancel their bodies and keep fixed safe messages',async()=>{
 for(const status of[404,500]){
  const probe=download({sizes:[32],status,cancelMode:'reject'});respondWith(probe);
  await assert.rejects(bounded(calendar.taxCalendarDocument(authorization,eventId)),error=>{safe(error);assert.match(error.message,status===404?/ya no existe/:/No fue posible descargar/);return true;});
  assert.equal(probe.state.bodyCancelCalls,1);assert.equal(probe.state.readerGets,0);assert.equal(probe.state.pulls,0);
 }
});

test('empty or absent bodies and invalid magic bytes still reject legitimate-format metadata',async()=>{
 for(const response of[new Response(null),new Response(new Uint8Array()),new Response('not a valid PDF')]){
  seed();runtime.configure({respond:request=>request.kind==='download'?response:undefined});await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),/contenido.*no es válido/);
 }
});

test('read errors and rejected cancellation are sanitized without leaving an unhandled rejection',async t=>{
 const errors=[];const listener=error=>errors.push(error);process.on('unhandledRejection',listener);t.after(()=>process.removeListener('unhandledRejection',listener));
 const probe=download({sizes:[32,32],errorAt:1,cancelMode:'reject'});respondWith(probe);
 await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),error=>{safe(error);assert.equal(error.message,'No fue posible descargar el respaldo.');return true;});
 await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(errors,[]);assert.equal(probe.state.readCalls,2);assert.equal(probe.state.readerCancelCalls,1);assert.equal(probe.state.releaseCalls,1);assert.equal(probe.state.eof,false);
});

test('the unchanged thirty-second signal aborts a pending read without awaiting a hung cancellation',async t=>{
 const abort=new AbortController(),timeouts=[],originalTimeout=AbortSignal.timeout;
 t.mock.method(AbortSignal,'timeout',milliseconds=>{timeouts.push(milliseconds);return milliseconds===30000?abort.signal:originalTimeout(milliseconds);});
 let storageSignal;const dispatch=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(input,init)=>{if(String(input).includes('/storage/'))storageSignal=init.signal;return dispatch(input,init);});
 const probe=download({stalled:true,cancelMode:'hang'});respondWith(probe);
 const pending=calendar.taxCalendarDocument(authorization,eventId);await bounded(probe.started);assert.equal(storageSignal,abort.signal);assert.equal(getEventListeners(abort.signal,'abort').length,1);abort.abort(Error(privateDetail));
 await assert.rejects(bounded(pending),error=>{safe(error);assert.equal(error.message,'No fue posible descargar el respaldo.');return true;});
 assert.ok(timeouts.includes(30000));assert.equal(probe.state.readCalls,1);assert.equal(probe.state.readerCancelCalls,1);assert.equal(probe.state.sourceCancelCalls,1);assert.equal(probe.state.releaseCalls,1);assert.equal(probe.state.arrayBufferCalls,0);assert.equal(probe.response.body.locked,false);
 assert.equal(getEventListeners(abort.signal,'abort').length,0);
});

test('view authorization and validated metadata still precede privileged download or body access',async()=>{
 const probe=download({sizes:[32]});respondWith(probe);runtime.configure({grants:[grant(false)]});
 await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),error=>error.status===403);assert.deepEqual(runtime.requests.map(x=>x.kind),['access']);assert.equal(probe.state.pulls,0);
 runtime.reset();roles.invalidateRoleAccessCaches();seed();runtime.configure({respond:request=>request.kind==='document'?Response.json({storagePath:'2/'+eventId+'/synthetic.pdf',mimeType:'text/html',fileName:'synthetic.pdf'}):undefined});
 await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),/tipo de archivo no permitido/);assert.deepEqual(runtime.requests.map(x=>x.kind),['access','document']);
});

test('provider fetch failures never expose storage details or the private cause',async()=>{
 seed();runtime.configure({respond:request=>{if(request.kind==='download')throw Error(privateDetail);}});
 await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),error=>{safe(error);assert.equal(error.message,'No fue posible descargar el respaldo.');return true;});
});

test('many tiny and empty chunks preserve byte order without a growing retained chunk list',async()=>{
 const bytes=Buffer.alloc(4096,65);bytes.set(Buffer.from('%PDF-'));
 const chunks=[new Uint8Array(),...[...bytes].flatMap(value=>[Uint8Array.of(value),new Uint8Array()])],probe=download({chunks});respondWith(probe);
 const result=await calendar.taxCalendarDocument(authorization,eventId);assert.deepEqual(result.bytes,bytes);assert.ok(result.bytes.buffer.byteLength<=64*1024);assert.equal(probe.state.readCalls,chunks.length+1);assert.equal(probe.state.eof,true);assert.equal(probe.state.sourceCancelCalls,0);assert.equal(probe.state.releaseCalls,1);
});

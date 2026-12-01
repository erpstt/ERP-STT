import test from 'node:test';
import assert from 'node:assert/strict';
import {supportAction,supportFile,validateSupportFiles,renderSupportEmail,deliverSupportJob} from '../dist/modules/support/support.service.js';
const pdf=Buffer.from('%PDF-1.7\nexample'),file={name:'captura.pdf',size:pdf.length,data:`data:application/pdf;base64,${pdf.toString('base64')}`};
test('support attachments: strict file validation and bounded content',()=>{
 assert.equal(validateSupportFiles([file])[0].bytes.toString(),pdf.toString());
 assert.throws(()=>validateSupportFiles([file,file,file,file]),/tres/);
 for(const bad of[{...file,name:'../a.pdf'},{...file,size:2},{...file,name:'a.html'},{...file,data:'data:application/pdf;base64,AAAA'},{...file,name:'a.xlsx',data:'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,AAAA',size:3}])assert.throws(()=>validateSupportFiles([bad]));
});
test('support service authorizes before decoding or storage and uses scoped user RPCs',async t=>{
 const oldFetch=globalThis.fetch,env={...process.env};t.after(()=>{globalThis.fetch=oldFetch;for(const key of['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY']){if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];}});
 process.env.SUPABASE_URL='https://support-test.example';process.env.SUPABASE_ANON_KEY='test-anon';process.env.SUPABASE_SERVICE_ROLE_KEY='test-service';
 const calls=[];let deny=true,prior=null;
 globalThis.fetch=async(url,request={})=>{
  const path=new URL(url).pathname,payload=request.body&&typeof request.body==='string'?JSON.parse(request.body):null;calls.push({path,request,payload});
  if(path.endsWith('/rpc/support_dashboard')){
   assert.equal(new Headers(request.headers).get('apikey'),'test-anon');assert.equal(new Headers(request.headers).get('authorization'),'Bearer user-token');assert.equal('p_action' in payload,false);
   return deny?Response.json({code:'42501'},{status:403}):Response.json({summary:{total:110}});
  }
  if(path.endsWith('/rpc/support_action')){
   assert.equal(new Headers(request.headers).get('apikey'),'test-anon');assert.equal(new Headers(request.headers).get('authorization'),'Bearer user-token');
   if(deny)return Response.json({code:'42501'},{status:403});
   if(payload.p_action==='options')return Response.json({permissions:{manage:false,canCreate:true},user:{id:7},subsidiaries:[{id:1}]});
   if(payload.p_action==='lookup')return Response.json(prior);
   if(payload.p_action==='file')return Response.json({object_path:`7/10000000-0000-4000-8000-000000000001/0-${'a'.repeat(64)}.pdf`,name:'prueba.pdf',mime:'application/pdf',size:pdf.length});
   return Response.json({id:9,number:'GNT-SOP-0000009'});
  }
  assert.equal(new Headers(request.headers).get('apikey'),'test-service');
  if(request.method==='POST')return Response.json({Key:'stored'});
  return new Response(pdf,{headers:{'Content-Length':String(pdf.length)}});
 };
 const input={request_id:'10000000-0000-4000-8000-000000000001',subsidiary_id:1,files:[{...file,data:'invalid'}]};
 await assert.rejects(supportAction('Bearer user-token','create',input),e=>e.status===403);assert.equal(calls.length,1);
 deny=false;const requesterOptions=await supportAction('Bearer user-token','options');assert.equal('transport' in requesterOptions,false);await assert.rejects(supportAction('Bearer user-token','create',{...input,subsidiary_id:2}),e=>e.status===403);assert.equal(calls.filter(x=>x.path.includes('/storage/')).length,0);
 const created=await supportAction('Bearer user-token','create',{...input,files:[file]});assert.equal(created.id,9);
 const upload=calls.find(x=>x.path.includes('/storage/'));assert.match(upload.path,/gentia-support\/7\/10000000/);assert.equal(upload.request.redirect,'error');
 const save=calls.find(x=>x.payload?.p_action==='create').payload.p_payload;assert.equal(save.files[0].name,file.name);assert.equal('data' in save.files[0],false);assert.match(save.files[0].path,/\/0-[0-9a-f]{64}\.pdf$/);
 const before=calls.length;prior=created;assert.deepEqual(await supportAction('Bearer user-token','create',input),created);assert.equal(calls.length-before,2);
 const downloaded=await supportFile('Bearer user-token',9,3);assert.equal(downloaded.buffer.toString(),pdf.toString());
 deny=true;const stored=calls.filter(x=>x.path.includes('/storage/')).length;await assert.rejects(supportFile('Bearer user-token',9,3),e=>e.status===403);await assert.rejects(supportAction('Bearer user-token','reply',{...input,id:99,body:'Additional information'}),e=>e.status===403);assert.equal(calls.filter(x=>x.path.includes('/storage/')).length,stored);
 await assert.rejects(supportAction('Bearer user-token','dashboard',{}),e=>e.status===403);deny=false;assert.equal((await supportAction('Bearer user-token','dashboard',{area_id:3})).summary.total,110);assert.deepEqual(calls.at(-1).payload,{p_payload:{area_id:3}});
});
test('support emails escape case content and distinguish rejection from uncertain SMTP outcomes',async t=>{
 const old=process.env.GENTIA_APP_URL;process.env.GENTIA_APP_URL='https://gentia.example';t.after(()=>{if(old===undefined)delete process.env.GENTIA_APP_URL;else process.env.GENTIA_APP_URL=old;});
 const payload={id:9,number:'GNT-SOP-0000009',subject:'<script>alert(1)</script>',heading:'Su caso fue creado',company:'A & B',requester:'Ana',priority:'ALTA',status:'NUEVO',body:'<img src=x onerror=alert(1)>'};
 const mail=renderSupportEmail(payload);assert.ok(mail.html.includes('GENT'));assert.ok(!mail.html.includes('<script>'));assert.ok(!mail.html.includes('<img src=x'));assert.ok(mail.html.includes('https://gentia.example/support.html?case=9'));assert.ok(mail.text.includes('Recibido'));
 const reminder=renderSupportEmail({...payload,heading:'Caso próximo a vencer',milestone:'RESPONSE',due_at:'2026-12-01T18:00:00Z',timezone:'America/Costa_Rica',assignee:'luis@example.com'});assert.match(reminder.text,/Primer contacto del equipo/);assert.match(reminder.text,/12:00/);assert.match(reminder.text,/luis@example.com/);assert.ok(reminder.html.includes('Hora de Costa Rica'));assert.ok(!reminder.html.includes('America/Costa_Rica'));
 const job={id:'id',lease:'lease',recipient:'requester@example.com',payload},finished=[];
 await deliverSupportJob(job,async message=>{assert.equal(message.to,job.recipient);assert.equal(message.disableFileAccess,true);return{accepted:[job.recipient],messageId:'smtp-1'};},async(...args)=>finished.push(args));assert.equal(finished.pop()[0],'ENVIADO');
 await deliverSupportJob(job,async()=>{throw{command:'RCPT TO',responseCode:550};},async(...args)=>finished.push(args));assert.equal(finished.pop()[0],'ERROR');
 await deliverSupportJob(job,async()=>{throw Error('socket disconnected after DATA');},async(...args)=>finished.push(args));assert.equal(finished.pop()[0],'INCIERTO');
 await assert.rejects(deliverSupportJob(job,async()=>({accepted:[job.recipient]}),async()=>{throw Error('persistence lost');}),/persistence lost/);
});

test('support settings errors identify the field without exposing database details',async t=>{
 const originalFetch=globalThis.fetch,oldUrl=process.env.SUPABASE_URL,oldAnon=process.env.SUPABASE_ANON_KEY;
 t.after(()=>{globalThis.fetch=originalFetch;if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;if(oldAnon===undefined)delete process.env.SUPABASE_ANON_KEY;else process.env.SUPABASE_ANON_KEY=oldAnon;});
 process.env.SUPABASE_URL='https://support-test.example';process.env.SUPABASE_ANON_KEY='test-anon';
 for(const[constraint,expected]of[['service_levels_check',/resolución/],['service_levels_check1',/aviso anticipado/],['service_levels_reminder_repeat_minutes_check',/al menos una hora/]]){
  globalThis.fetch=async()=>Response.json({code:'23514',message:`new row for relation "service_levels" violates check constraint "${constraint}"`},{status:400});
  await assert.rejects(supportAction('Bearer user-token','settings-save',{}),e=>e.status===400&&expected.test(e.message)&&!e.message.includes('service_levels'));
 }
});

test('catalog delete uses user RPC only and returns safe permission, reference and revision errors',async t=>{
 const before={fetch:globalThis.fetch,url:process.env.SUPABASE_URL,anon:process.env.SUPABASE_ANON_KEY};t.after(()=>{globalThis.fetch=before.fetch;for(const[key,value]of[['SUPABASE_URL',before.url],['SUPABASE_ANON_KEY',before.anon]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}});process.env.SUPABASE_URL='https://support-test.example';process.env.SUPABASE_ANON_KEY='test-anon';
 const payload={id:3,kind:'area',updated_at:'2026-12-01T14:00:00Z'};let code=null;
 globalThis.fetch=async(url,request)=>{assert.equal(new URL(url).pathname,'/rest/v1/rpc/support_action');assert.equal(new Headers(request.headers).get('apikey'),'test-anon');assert.equal(new Headers(request.headers).get('authorization'),'Bearer user-token');assert.deepEqual(JSON.parse(request.body),{p_action:'catalog-delete',p_payload:payload});return code?Response.json({code,message:'internal SQL detail must stay hidden'},{status:400}):Response.json({id:3,deleted:true});};
 assert.deepEqual(await supportAction('Bearer user-token','catalog-delete',payload),{id:3,deleted:true});
 for(const[c,status,message]of[['42501',403,/permiso/],['23503',409,/casos asociados/],['40001',409,/antes de eliminarlo/],['P0002',404,/categoría ya no/],['XX000',400,/No fue posible eliminar/]]){code=c;await assert.rejects(supportAction('Bearer user-token','catalog-delete',payload),e=>e.status===status&&message.test(e.message)&&!e.message.includes('internal SQL'));}
});

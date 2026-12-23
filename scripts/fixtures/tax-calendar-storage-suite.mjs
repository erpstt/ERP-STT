// Test registration only, reached after the legacy entrypoint rejects arguments.
import assert from 'node:assert/strict';
import {test,before,beforeEach,afterEach,after} from 'node:test';
import {isolatedTaxCalendarStorageRuntime,syntheticStorageConfig,syntheticStorageAuthorization as authorization,syntheticStoragePdf as pdf,syntheticEventId as eventId,syntheticOtherEventId as otherEventId} from './isolated-tax-calendar-storage-runtime.mjs';

let runtime,calendar,roles;
before(async()=>{
  runtime=await isolatedTaxCalendarStorageRuntime();
  calendar=await import('../../dist/modules/tax-calendar/tax-calendar.service.js');
  roles=await import('../../dist/modules/security-catalogs/role-access-matrix.module.js');
});
beforeEach(()=>{runtime.reset();roles.invalidateRoleAccessCaches();});
afterEach(()=>{runtime.assertClean();roles.invalidateRoleAccessCaches();});
after(async()=>{if(runtime)await runtime.close();});
const privateContext='P176_SYNTHETIC_PRIVATE_STORAGE_CONTEXT';
const grant=(view=true,create=true,edit=true,remove=true)=>({resourceKey:'tax:tax-calendar',canView:view,canCreate:create,canEdit:edit,canDelete:remove});
const filePayload=(overrides={})=>({subsidiaryId:2,documentType:'file_upload',file:{name:'synthetic.pdf',mimeType:'application/pdf',size:pdf.length,dataUrl:'data:application/pdf;base64,'+pdf.toString('base64')},...overrides});
const kinds=()=>runtime.requests.map(request=>request.kind==='calendar'?request.body.p_action:request.kind);
const storage=()=>runtime.requests.filter(request=>['upload','download','remove'].includes(request.kind));
function seed(id=eventId,company='2',name='original.pdf',bytes=pdf){
  const storagePath=company+'/'+id+'/'+name,file={name,mimeType:'application/pdf',size:bytes.length,storagePath};
  runtime.objects.set(storagePath,Buffer.from(bytes));runtime.events.set(id,{id,subsidiaryId:company,documentType:'file_upload',file});return storagePath;
}
function safe(error){assert.ok(!String(error.message).includes(privateContext));assert.ok(!String(error.message).includes(syntheticStorageConfig.SUPABASE_SERVICE_ROLE_KEY));return true;}
const denied=status=>error=>{assert.equal(error.status,status);return safe(error);};

test('calendar Storage fixture owns an empty CWD and only OS plus synthetic environment',()=>{
  const allowed=new Set(['SystemRoot','WINDIR','COMSPEC','PATHEXT','PATH','Path','TEMP','TMP',...Object.keys(syntheticStorageConfig)]);
  assert.ok(Object.keys(process.env).every(key=>allowed.has(key)));assert.equal(process.cwd(),runtime.directory);
  for(const key of ['DATABASE_URL','SUPABASE_DB_HOST','SUPABASE_DB_PASSWORD','PGPASSWORD','SMTP_PASSWORD','ERP_TEST_PASSWORD','NODE_OPTIONS','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','CHROME_PATH'])assert.equal(Object.hasOwn(process.env,key),false);
});

test('real calendar service creates, privately downloads and deletes an attachment in an assigned company',async()=>{
  const unrelated='smoke/synthetic-only/untouched.pdf';runtime.objects.set(unrelated,Buffer.from('unrelated synthetic object'));
  const saved=await calendar.taxCalendarAction(authorization,'save',filePayload({storagePath:privateContext,storage_path:privateContext}));
  assert.equal(saved.success,true);assert.match(saved.id,/^[a-f0-9-]{36}$/);assert.deepEqual(kinds(),['access','options','upload','save']);
  const event=runtime.events.get(saved.id);assert.equal(event.subsidiaryId,'2');
  assert.match(event.file.storagePath,new RegExp('^2/'+saved.id+'/[a-f0-9-]{36}-synthetic\\.pdf$'));
  assert.equal(Object.hasOwn(event,'storagePath'),false);assert.equal(Object.hasOwn(event,'storage_path'),false);
  assert.equal(runtime.objects.has(event.file.storagePath),true);assert.deepEqual(runtime.objects.get(event.file.storagePath),pdf);
  assert.deepEqual(await calendar.taxCalendarDocument(authorization,saved.id),{bytes:pdf,mimeType:'application/pdf',fileName:'synthetic.pdf'});
  assert.equal(storage().at(-1).url.pathname.startsWith('/storage/v1/object/authenticated/tax-calendar/'),true);
  assert.equal(storage().at(-1).headers.get('Authorization'),'Bearer '+syntheticStorageConfig.SUPABASE_SERVICE_ROLE_KEY);
  assert.equal((await calendar.taxCalendarAction(authorization,'delete',{id:saved.id})).success,true);
  assert.equal(runtime.events.has(saved.id),false);assert.equal(runtime.objects.has(event.file.storagePath),false);
  assert.equal(runtime.objects.size,1);assert.equal(runtime.objects.has(unrelated),true);
  assert.deepEqual(storage().map(request=>request.kind),['upload','download','remove']);
  assert.deepEqual(storage().at(-1).body.prefixes,[event.file.storagePath]);
});

test('replacement uploads before committing metadata and removes only the obsolete object',async()=>{
  const old=seed(),untouched=seed(otherEventId,'1');
  assert.equal((await calendar.taxCalendarAction(authorization,'save',filePayload({id:eventId}))).success,true);
  assert.deepEqual(kinds(),['access','options','get','upload','save','remove']);
  const current=runtime.events.get(eventId).file.storagePath;assert.notEqual(current,old);
  assert.equal(runtime.objects.has(current),true);assert.equal(runtime.objects.has(old),false);assert.equal(runtime.objects.has(untouched),true);
  assert.deepEqual(storage().at(-1).body.prefixes,[old]);
});

test('an assigned filer may replace with edit and file while manage remains false',async()=>{
  seed();runtime.configure({grants:[grant(true,false,true,false)],permissions:{view:true,file:true,manage:false}});
  assert.equal((await calendar.taxCalendarAction(authorization,'save',filePayload({id:eventId}))).success,true);
  assert.equal(runtime.events.get(eventId).subsidiaryId,'2');assert.deepEqual(storage().map(request=>request.kind),['upload','remove']);
});

test('missing Bearer and exact grants reject before Storage and preserve all seeded objects',async()=>{
  const old=seed();
  await assert.rejects(calendar.taxCalendarAction('','save',filePayload()),denied(401));
  await assert.rejects(calendar.taxCalendarDocument('',eventId),denied(401));assert.equal(runtime.requests.length,0);
  for(const [permissions,action,payload] of [[grant(false),'save',filePayload()],[grant(true,false),'save',filePayload()],[grant(true,true,false),'save',filePayload({id:eventId})],[grant(true,true,true,false),'delete',{id:eventId}]]){
    roles.invalidateRoleAccessCaches();runtime.configure({grants:[permissions]});
    await assert.rejects(calendar.taxCalendarAction(authorization,action,payload),denied(403));
    assert.equal(storage().length,0);assert.equal(runtime.objects.has(old),true);
  }
});

test('assigned-company upload options are checked before reading encoded bytes',async()=>{
  for(const options of [{permissions:{view:true,file:false,manage:true}},{permissions:{view:true,file:true,manage:false}},{subsidiaries:[{id:1}]},{subsidiaries:[{id:2,isActive:false}]}]){
    runtime.reset();roles.invalidateRoleAccessCaches();runtime.configure(options);
    const payload=filePayload();let decoded=0;Object.defineProperty(payload.file,'dataUrl',{get(){decoded++;throw Error(privateContext);}});
    await assert.rejects(calendar.taxCalendarAction(authorization,'save',payload),denied(403));assert.equal(decoded,0);assert.equal(storage().length,0);
  }
});

test('an event outside assigned companies cannot upload even into an allowed destination',async()=>{
  seed(eventId,'1');runtime.configure({subsidiaries:[{id:2}]});
  await assert.rejects(calendar.taxCalendarAction(authorization,'save',filePayload({id:eventId})),denied(403));
  assert.deepEqual(kinds(),['access','options','get']);assert.equal(storage().length,0);
});

test('invalid MIME, signatures, size and file names are rejected before object writes',async()=>{
  const invalid=[
    {name:'synthetic.pdf',mimeType:'application/pdf',size:4,dataUrl:'data:text/html;base64,'+Buffer.from('test').toString('base64')},
    {name:'synthetic.pdf',mimeType:'application/pdf',size:7,dataUrl:'data:application/pdf;base64,'+Buffer.from('invalid').toString('base64')},
    {name:'synthetic.pdf',mimeType:'application/pdf',size:1,dataUrl:'data:application/pdf;base64,'+pdf.toString('base64')},
    {name:'../synthetic.pdf',mimeType:'application/pdf',size:pdf.length,dataUrl:'data:application/pdf;base64,'+pdf.toString('base64')},
    {name:'synthetic.pdf',mimeType:'application/pdf',dataUrl:'data:application/pdf;base64,'+Buffer.alloc(5*1024*1024+1,65).toString('base64')}
  ];
  for(const file of invalid){runtime.reset();roles.invalidateRoleAccessCaches();await assert.rejects(calendar.taxCalendarAction(authorization,'save',filePayload({file})),safe);assert.equal(storage().length,0);assert.equal(runtime.events.size,0);}
});

test('an upload provider failure is safe and never calls final metadata save',async()=>{
  runtime.configure({respond:request=>request.kind==='upload'?Response.json({message:privateContext},{status:500}):undefined});
  await assert.rejects(calendar.taxCalendarAction(authorization,'save',filePayload()),error=>{safe(error);assert.match(error.message,/almacenamiento seguro/);return true;});
  assert.deepEqual(kinds(),['access','options','upload']);assert.equal(runtime.events.size,0);assert.equal(runtime.objects.size,0);
});

test('final database denial cleans only the new upload and preserves original and unrelated objects',async()=>{
  const old=seed(),other=seed(otherEventId,'1');
  runtime.configure({respond:request=>request.kind==='calendar'&&request.body.p_action==='save'?Response.json({message:'Synthetic final permission denied',code:'42501'},{status:403}):undefined});
  await assert.rejects(calendar.taxCalendarAction(authorization,'save',filePayload({id:eventId})),/Synthetic final permission denied/);
  assert.deepEqual(kinds(),['access','options','get','upload','save','remove']);
  const [uploaded,removed]=storage();assert.equal(removed.storagePath,uploaded.storagePath);assert.notEqual(removed.storagePath,old);
  assert.equal(runtime.objects.has(old),true);assert.equal(runtime.objects.has(other),true);assert.equal(runtime.objects.size,2);
  assert.equal(runtime.events.get(eventId).file.storagePath,old);
});

test('failed compensation retains the final denial and never reveals private Storage details',async t=>{
  const old=seed(),errors=[];t.mock.method(console,'error',(...args)=>errors.push(args.map(String).join(' ')));
  runtime.configure({respond:request=>request.kind==='calendar'&&request.body.p_action==='save'?Response.json({message:'Synthetic final permission denied'},{status:403}):request.kind==='remove'?Response.json({message:privateContext},{status:500}):undefined});
  await assert.rejects(calendar.taxCalendarAction(authorization,'save',filePayload({id:eventId})),/Synthetic final permission denied/);
  assert.equal(runtime.events.get(eventId).file.storagePath,old);assert.equal(errors.length,1);assert.ok(errors.every(error=>!error.includes(privateContext)));
});

test('obsolete-object cleanup failure retains a successful replacement and fixed diagnostic',async t=>{
  seed();const errors=[];t.mock.method(console,'error',(...args)=>errors.push(args.map(String).join(' ')));
  runtime.configure({respond:request=>request.kind==='remove'?Response.json({message:privateContext},{status:500}):undefined});
  assert.equal((await calendar.taxCalendarAction(authorization,'save',filePayload({id:eventId}))).success,true);
  assert.equal(errors.length,1);assert.ok(errors.every(error=>!error.includes(privateContext)));
  assert.equal(runtime.objects.has(runtime.events.get(eventId).file.storagePath),true);
});

test('a denied delete leaves metadata and object untouched without privileged removal',async()=>{
  const old=seed();runtime.configure({respond:request=>request.kind==='calendar'&&request.body.p_action==='delete'?Response.json({message:'Synthetic delete denied',code:'42501'},{status:403}):undefined});
  await assert.rejects(calendar.taxCalendarAction(authorization,'delete',{id:eventId}),/Synthetic delete denied/);
  assert.equal(storage().length,0);assert.equal(runtime.events.has(eventId),true);assert.equal(runtime.objects.has(old),true);
});

test('denied metadata or missing object cannot fall back to a public download',async()=>{
  runtime.configure({respond:request=>request.kind==='document'?Response.json({message:'Synthetic document denied',code:'42501'},{status:403}):undefined});
  await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),/Synthetic document denied/);assert.equal(storage().length,0);
  runtime.reset();roles.invalidateRoleAccessCaches();const object=seed();runtime.objects.delete(object);
  await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),/ya no existe/);
  assert.deepEqual(storage().map(request=>request.kind),['download']);assert.match(storage()[0].url.pathname,/\/object\/authenticated\/tax-calendar\//);
});

test('invalid or cross-event metadata is rejected before a privileged download',async()=>{
  for(const metadata of [{storagePath:'../outside',mimeType:'application/pdf',fileName:'synthetic.pdf'},
    {storagePath:'2/'+otherEventId+'/synthetic.pdf',mimeType:'application/pdf',fileName:'synthetic.pdf'},
    {storagePath:'2/'+eventId+'/synthetic.pdf',mimeType:'text/html',fileName:'synthetic.pdf'},
    {storagePath:'2/'+eventId+'/synthetic.pdf',mimeType:'application/pdf',fileName:'../synthetic.pdf'}]){
    runtime.reset();roles.invalidateRoleAccessCaches();runtime.configure({respond:request=>request.kind==='document'?Response.json(metadata):undefined});
    await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),safe);assert.equal(storage().length,0);
  }
});

test('private PDF, PNG and JPEG downloads validate actual bytes and declared size',async()=>{
  const formats=[['synthetic.pdf','application/pdf',pdf],['synthetic.png','image/png',Buffer.from([137,80,78,71,13,10,26,10])],['synthetic.jpg','image/jpeg',Buffer.from([255,216,255,0])]];
  for(const [name,mimeType,bytes] of formats){
    runtime.reset();roles.invalidateRoleAccessCaches();const object='2/'+eventId+'/'+name;
    runtime.events.set(eventId,{id:eventId,subsidiaryId:'2',file:{name,mimeType,size:bytes.length,storagePath:object}});runtime.objects.set(object,bytes);
    assert.deepEqual(await calendar.taxCalendarDocument(authorization,eventId),{bytes,mimeType,fileName:name});
  }
  runtime.reset();roles.invalidateRoleAccessCaches();seed();runtime.configure({respond:request=>request.kind==='download'?new Response('synthetic malformed PDF'):undefined});
  await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),/contenido.*no es v/);
  runtime.reset();roles.invalidateRoleAccessCaches();seed();let reads=0;
  runtime.configure({respond:request=>{if(request.kind!=='download')return;const result=new Response(pdf,{headers:{'Content-Length':String(5*1024*1024+1)}});result.arrayBuffer=async()=>{reads++;throw Error(privateContext);};return result;}});
  await assert.rejects(calendar.taxCalendarDocument(authorization,eventId),/l.mite permitido/);assert.equal(reads,0);
});

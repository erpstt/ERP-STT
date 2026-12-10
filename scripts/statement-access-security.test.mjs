import assert from 'node:assert/strict';
import {test} from 'node:test';
import {primeRoleAccessCache,invalidateRoleAccessCaches} from '../dist/modules/security-catalogs/role-access-matrix.module.js';
import {customerStatement,statementSettings} from '../dist/modules/notifications/customer-statement.js';
import {requireCustomerStatementAccess} from '../dist/modules/notifications/statement-access.service.js';
import {statementRpc} from '../dist/modules/notifications/statement-access.service.js';
import {statementToday,validStatementCutoff} from '../public/statement-cutoff.js';

test('cutoff uses the Costa Rica day across UTC midnight and rejects impossible or future dates',async t=>{
 assert.equal(statementToday(new Date('2026-12-03T00:15:00Z')),'2026-12-02');
 assert.equal(statementToday(new Date('2027-01-01T01:00:00Z')),'2026-12-31');
 assert.equal(validStatementCutoff('2026-12-02','2026-12-02'),true);
 for(const date of ['2026-12-03','2026-02-30','0000-01-01','not-a-date'])assert.equal(validStatementCutoff(date,'2026-12-02'),false);
 const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Unexpected network');};t.after(()=>{globalThis.fetch=original;invalidateRoleAccessCaches();});
 await primeRoleAccessCache('Bearer synthetic-cutoff',{isAdmin:true,grants:[]});
 for(const action of ['get','pdf','send'])for(const cutoff of ['2099-12-03','2026-02-30',''])await assert.rejects(customerStatement('Bearer synthetic-cutoff',1,action,{cutoff}),e=>e.status===400&&e.message.includes('fecha de Costa Rica'));
 assert.equal(calls,0);
});

test('statement business errors explain the cause without exposing arbitrary SQL messages',async t=>{
 const fetchBefore=globalThis.fetch,env={...process.env};Object.assign(process.env,{SUPABASE_URL:'https://synthetic.invalid',SUPABASE_PUBLISHABLE_KEY:'synthetic-public',SUPABASE_ANON_KEY:'synthetic-public'});t.after(()=>{globalThis.fetch=fetchBefore;for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];Object.assign(process.env,env);});
 for(const [message,expected]of [['STATEMENT_NO_BALANCE',/no tiene saldo pendiente/],['STATEMENT_AUTOMATIC_DISABLED',/automático está desactivado/],['PRIVATE_SQL_DETAIL',/No se pudo registrar el envío/]]){globalThis.fetch=async()=>Response.json({code:'22023',message},{status:400});await assert.rejects(statementRpc('Bearer synthetic-errors','statement_send',{}),error=>error.status===400&&expected.test(error.message)&&!error.message.includes('PRIVATE_SQL_DETAIL'));}
});

test('statement services enforce read/send/settings permissions before any data or PDF call',async t=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Unexpected network');};t.after(()=>{globalThis.fetch=original;invalidateRoleAccessCaches();});
 const grant=(resourceKey,edit=false)=>({resourceKey,canView:true,canEdit:edit});
 for(const grants of [[],[grant('reports:accounting-reports')],[grant('entities:customers',true)],[grant('inventory:products')]]){
  await primeRoleAccessCache('Bearer synthetic-denied',{isAdmin:false,grants});
  for(const action of ['get','send','pdf'])await assert.rejects(customerStatement('Bearer synthetic-denied',1,action,{cutoff:'2026-10-31'}),e=>e.status===403);
 }
 await primeRoleAccessCache('Bearer synthetic-reader',{isAdmin:false,grants:[grant('reports:accounting-reports'),grant('entities:customers')]});
 await requireCustomerStatementAccess('Bearer synthetic-reader','get');await requireCustomerStatementAccess('Bearer synthetic-reader','pdf');
 await assert.rejects(customerStatement('Bearer synthetic-reader',1,'send',{cutoff:'2026-10-31'}),e=>e.status===403);
 await assert.rejects(statementSettings('Bearer synthetic-reader','get',{}),e=>e.status===403);
 await assert.rejects(customerStatement('',1,'get',{}),e=>e.status===401);assert.equal(calls,0);
});

test('statement reads and sends preserve user JWT/company and sanitize SQL denial with mocked transport',async t=>{
 const original=globalThis.fetch,env={...process.env};const calls=[];let denied=false;
 Object.assign(process.env,{SUPABASE_URL:'https://synthetic.invalid',SUPABASE_PUBLISHABLE_KEY:'synthetic-public',SUPABASE_ANON_KEY:'synthetic-public',SMTP_HOST:'smtp.invalid',SMTP_FROM:'fixture@example.invalid',EMAIL_NOTIFICATIONS_ENABLED:'true'});
 globalThis.fetch=async(url,options)=>{calls.push({url:String(url),...options});return new Response(JSON.stringify(denied?{code:'42501',message:'PRIVATE_SQL_DETAIL'}:{statement:{saldo_total:95},queued:true}),{status:denied?403:200,headers:{'Content-Type':'application/json'}});};
 t.after(()=>{globalThis.fetch=original;for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];Object.assign(process.env,env);invalidateRoleAccessCaches();});
 for(const edit of [false,true]){
  const auth='Bearer synthetic-'+edit;await primeRoleAccessCache(auth,{isAdmin:false,grants:[{resourceKey:'reports:accounting-reports',canView:true},{resourceKey:'entities:customers',canView:true,canEdit:edit}]});
  const data=await customerStatement(auth,1,'get',{cutoff:'2026-10-31',subsidiaryId:2});assert.equal(data.access.canSend,edit);
  if(edit)await customerStatement(auth,1,'send',{cutoff:'2026-10-31',subsidiaryId:2,requestId:'00000000-0000-4000-8000-000000000001',note:'Synthetic'});
 }
 assert.equal(calls.length,5);for(const c of calls){assert.equal(new Headers(c.headers).get('apikey'),'synthetic-public');assert.match(new Headers(c.headers).get('Authorization'),/^Bearer synthetic-/);assert.equal(JSON.parse(c.body).p_sid,2);assert.match(c.url,/statement_(customer|send|reply_history)$/);}
 denied=true;await assert.rejects(customerStatement('Bearer synthetic-true',1,'get',{cutoff:'2026-10-31'}),e=>e.status===403&&!e.message.includes('PRIVATE_SQL_DETAIL'));
});

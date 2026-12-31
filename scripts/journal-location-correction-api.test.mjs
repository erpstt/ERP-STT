import assert from'node:assert/strict';
import {test,beforeEach,afterEach,after}from'node:test';
import {journalLocationCorrection}from'../dist/modules/accounting-catalogs/journal-location-correction.service.js';
import {journalViewDetail}from'../dist/modules/accounting-catalogs/journal-entry.service.js';
import {primeRoleAccessCache,invalidateRoleAccessCaches}from'../dist/modules/security-catalogs/role-access-matrix.module.js';
const originalFetch=globalThis.fetch,originalUrl=process.env.SUPABASE_URL,originalKey=process.env.SUPABASE_ANON_KEY,auth='Bearer synthetic-location-admin';let calls;
const body={lineId:7474,locationId:5,revision:'a'.repeat(32),reason:'Complete the missing location for this expense line.',acknowledged:true};
beforeEach(async()=>{process.env.SUPABASE_URL='https://journal-location.example.invalid';process.env.SUPABASE_ANON_KEY='synthetic-key';calls=[];invalidateRoleAccessCaches();await primeRoleAccessCache(auth,{isAdmin:true,grants:[]});globalThis.fetch=async(url,init)=>{calls.push({url:String(url),init});return Response.json({success:true});};});
afterEach(()=>{globalThis.fetch=originalFetch;invalidateRoleAccessCaches();});after(()=>{for(const [key,value]of[['SUPABASE_URL',originalUrl],['SUPABASE_ANON_KEY',originalKey]])if(value===undefined)delete process.env[key];else process.env[key]=value;});
test('preview and correction use dedicated RPCs and preserve the caller identity',async()=>{
 await journalLocationCorrection(auth,2029);assert.ok(calls[0].url.endsWith('/journal_line_location_correction_options'));assert.deepEqual(JSON.parse(calls[0].init.body),{p_journal_id:2029});
 await journalLocationCorrection(auth,2029,body);assert.ok(calls[1].url.endsWith('/correct_journal_line_location'));assert.deepEqual(JSON.parse(calls[1].init.body),{p_journal_id:2029,p_line_id:7474,p_location_id:5,p_expected_revision:'a'.repeat(32),p_reason:body.reason});assert.equal(new Headers(calls[1].init.headers).get('Authorization'),auth);
});
test('administrator receives a separate correction capability even when manual journal editing is unavailable',async()=>{
 globalThis.fetch=async()=>Response.json({access:{canEdit:false},journals:[{journal_id:2029,status:'CONTABILIZADO'}]});
 const r=await journalViewDetail(auth,2029);assert.equal(r.access.canEdit,false);assert.equal(r.access.canCorrectLocation,true);
});
test('invalid IDs, extra write fields, stale-format revision and missing acknowledgement never reach provider',async()=>{
 for(const id of[0,-1,1.1,Number.MAX_SAFE_INTEGER+1])await assert.rejects(journalLocationCorrection(auth,id),e=>e.status===400);
 for(const patch of[{lineId:'7474'},{locationId:null},{revision:'invalid'},{reason:'short'},{acknowledged:false},{debit:0},{requestedBy:4}])await assert.rejects(journalLocationCorrection(auth,2029,{...body,...patch}),e=>e.status===400);assert.equal(calls.length,0);
});
test('anonymous and journal readers cannot access the provider',async()=>{
 await assert.rejects(journalLocationCorrection('',2029),e=>e.status===401);await primeRoleAccessCache(auth,{isAdmin:false,grants:[{resourceKey:'accounting:journals',canView:true,canEdit:false}]});await assert.rejects(journalLocationCorrection(auth,2029,body),e=>e.status===403);assert.equal(calls.length,0);
});
test('database administrator, scope, conflict and unexpected failures use fixed public messages',async()=>{
 for(const [code,status]of[['42501',403],['PJL01',409],['55000',409],['XX000',503]]){globalThis.fetch=async()=>Response.json({code,message:'synthetic private SQL detail'},{status:400});await assert.rejects(journalLocationCorrection(auth,2029,body),e=>e.status===status&&!e.message.includes('private SQL'));}
});

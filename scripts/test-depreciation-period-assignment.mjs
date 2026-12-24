import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
try{assertIsolatedTestArgs();}catch{process.stderr.write('Isolated depreciation period assignment tests accept no arguments.\n');process.exit(2);}
const {setupDepreciationPeriodAssignmentIsolated}=await import('./fixtures/setup-depreciation-period-assignment-isolated.mjs');
let f;
before(async()=>{f=await setupDepreciationPeriodAssignmentIsolated();});
after(async()=>{if(f)await f.close();});
async function tx(t){await f.owner();await f.db.exec('begin');t.after(async()=>{await f.db.exec('rollback;reset role');f.runtime.assertClean();});await f.assume();}
async function reject(t,label,run){await f.db.exec('savepoint denied_preview');let recorded;try{await assert.rejects(run,error=>{assert.equal(error.code,'42501');recorded={label,code:error.code,message:error.message};return true;});}finally{await f.db.exec('rollback to savepoint denied_preview;release savepoint denied_preview');}assert.ok(recorded);t.diagnostic('DEPRECIATION_PERIOD_REJECTION '+JSON.stringify(recorded));}
async function originalPair(){const results=[];for(const [index,date]of ['2026-08-31','2026-09-01'].entries()){await f.assume();const preview=await f.previewPeriod(date),expected=f.calendarEvidence.expectedPeriods[index];assert.ok(preview.period,'Original date has an assigned period');assert.equal(Number(preview.period.id),expected.id);assert.equal(preview.period.name,expected.period_name);assert.equal(preview.period.closed,false);assert.equal(expected.subsidiary_id,1);assert.ok(date>=expected.start_date&&date<=expected.end_date);results.push({date,period:preview.period.name,id:Number(preview.period.id)});}assert.notEqual(results[0].id,results[1].id);assert.notEqual(results[0].period,results[1].period);return results;}

test('the original August31 September1 pair selects distinct adjacent synthetic periods without financial writes',async t=>{
 await tx(t);const before=await f.snapshot(),catalogBefore=await f.catalog();const results=await originalPair();assert.deepEqual(await f.snapshot(),before);assert.deepEqual(await f.catalog(),catalogBefore);assert.equal(await f.value('select count(*)::int value from sequence_security_private.contexts'),0);t.diagnostic('DEPRECIATION_PERIOD_ENGINE_EVIDENCE '+JSON.stringify({automaticAssignment:true,results,calendar:f.calendarEvidence,limits:'Actual preview only, selected25 relation snapshots and synthetic native identity; no posting/amounts/hosted Auth/concurrency acceptance'}));
});
test('a native view-only actor may inspect the same original period boundaries without a create permission',async t=>{
 await tx(t);await f.owner();assert.equal(await f.value("select bool_and(can_view and not can_create)value from role_access_matrix where role_id=3 and resource_key='fixed-assets:asset-depreciations'"),true);const before=await f.snapshot();for(const [index,date]of ['2026-08-31','2026-09-01'].entries()){await f.assume(1,3,1);const result=await f.previewPeriod(date);assert.equal(Number(result.period.id),f.calendarEvidence.expectedPeriods[index].id);}assert.deepEqual(await f.snapshot(),before);
});
test('wrong native device rejects and a legitimate company switch cannot expose another company calendar',async t=>{
 await tx(t);const before=await f.snapshot();await f.assume(1,1,1,2);await reject(t,'wrong device',()=>f.previewPeriod('2026-09-01'));
 await f.assume(1,1,2,1);const foreign=await f.previewPeriod('2026-09-01');if(foreign.period){assert.ok(![9101,9102].includes(Number(foreign.period.id)));await f.owner();assert.equal(await f.value('select subsidiary_id::int value from fiscal_periods where fiscal_period_id=$1',[foreign.period.id]),2);}else assert.equal(foreign.period,null);assert.deepEqual(await f.snapshot(),before);
});
test('revoking only the synthetic actor view permission immediately rejects the protected preview',async t=>{
 await tx(t);await f.owner();const changed=await f.rows("update role_access_matrix set can_view=false where role_id=1 and resource_key='fixed-assets:asset-depreciations'returning role_id");assert.equal(changed.length,1);const before=await f.snapshot();await f.assume();await reject(t,'view permission revoked',()=>f.previewPeriod('2026-08-31'));assert.deepEqual(await f.snapshot(),before);
});

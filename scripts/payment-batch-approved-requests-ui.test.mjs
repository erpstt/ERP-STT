import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';

test('consulta solicitudes aprobadas sin exigir ni enviar un vencimiento de factura',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t,{viewport:{width:1500,height:1000}});
 await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic-approved-requests'));
 let queries=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/**',async route=>{
  const action=new URL(route.request().url()).pathname.split('/').pop();let json={};
  if(action==='access')json={view:false,manage:true,download:true};
  else if(action==='options')json={company:{name:'Empresa de demostración'},accounts:[{id:1,name:'Cuenta de demostración USD',bankId:1,currencyId:1,currencyCode:'USD',balance:5000}],currencies:[{id:1,code:'USD'}],suppliers:[],formats:[{id:1,code:'BAC',name:'Formato de demostración',extension:'.txt'}]};
  else if(action==='candidates'){
   assert.deepEqual(route.request().postDataJSON(),{currencyId:'1',supplierId:null,bankAccountId:'1'});queries++;
   json=[{id:16,number:'SOL-DEMO-16',dueDate:'2027-12-31',amount:1495},{id:17,number:'SOL-DEMO-17',dueDate:'2026-11-04',amount:575}].map(row=>({...row,supplier:'Proveedor de demostración',currencyId:1,currency:'USD',valid:true,ibanValid:true,taxIdValid:true,iban:'CR75010100000000000001',invoices:[]}));
  }else throw Error('Unexpected approved-request route '+action);
  await route.fulfill({json});
 });
 await page.goto(baseURL+'/payment-batches.html');assert.equal(await page.locator('#dueTo').count(),0);
 await page.locator('#bankAccount').selectOption('1');await page.locator('#findCandidates').click();
 await page.locator('[data-candidate-id="16"]').waitFor();assert.equal(await page.locator('[data-candidate-id]').count(),2);assert.equal(queries,1);
 await mkdir('.task-tmp/approved-payment-requests',{recursive:true});await page.screenshot({path:'.task-tmp/approved-payment-requests/desktop.png'});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('#candidateFilters .filter-grid').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
 assert.deepEqual(errors,[]);
});

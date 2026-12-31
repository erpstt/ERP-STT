import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
const options={locations:[{id:1,name:'Synthetic Jamaica'}],baseCurrencyId:1,baseCurrencyCode:'USD',accounts:[{id:5,bank:'Synthetic bank',number:'005',name:'Origin',currencyId:1,currencyCode:'USD',balance:900},{id:6,bank:'Synthetic bank',number:'006',name:'Destination',currencyId:1,currencyCode:'USD',balance:1100}],rates:[],commissionAccounts:[],access:{canView:true,canCreate:true,canEdit:true,canDelete:true}};
const header={location_id:1,transfer_id:1,transfer_number:'TRF-SYNTHETIC-1',transfer_date:'2026-12-29',accreditation_date:'2026-12-29',from_account_id:5,to_account_id:6,source_amount:100,destination_amount:100,source_base_rate:1,destination_base_rate:1,commission_amount:0,concept:'Synthetic transfer',bank_confirmation:'KEEP-REFERENCE',status:'APROBADA'};
const deferred=()=>{let release;const promise=new Promise(r=>release=r);return{promise,release};};
async function fixture(t,{width=1500,height=950,allowed=true,saveGate=null,voidGate=null,detailGate=null,accreditationDate=header.accreditation_date,locations=options.locations}={}){
 const{page,baseURL}=await bankBrowserFixture(t,{viewport:{width,height}}),calls=[],errors=[];let voided=false;
 page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
 await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-token');localStorage.setItem('nexo_device_token','synthetic-device');localStorage.setItem('nexo_company','1');localStorage.setItem('nexo_role','1');});
 const html=await readFile('public/bank-transfers.html','utf8');
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin!==baseURL)return route.fallback();
  if(url.pathname==='/bank-transfers.html')return route.fulfill({contentType:'text/html',body:html.replace('</head>','<link rel="stylesheet" href="/gentia-theme.css"><script defer src="/record-audit.js"></script></head>')});
  if(!url.pathname.startsWith('/api/'))return route.fallback();
  const call={path:url.pathname,method:req.method(),body:req.postDataJSON()};calls.push(call);
  const actions={canEdit:allowed&&!voided,canVoid:allowed&&!voided,reason:voided?'La transferencia está anulada.':null};let result;
  if(call.path==='/api/audit/record-actor')result={created_by_name:'Synthetic author',actor_type:'HUMAN'};
  else if(call.path==='/api/banking/transfers/options')result={...options,locations,access:{...options.access,canEdit:allowed,canDelete:allowed}};
  else if(call.path.endsWith('/report'))result={summary:{totalTransferred:voided?0:100,fxGainLoss:0},rows:[{transfer_id:1,transfer_number:header.transfer_number,transfer_date:header.transfer_date,accreditation_date:header.accreditation_date,source_account:'Synthetic origin',destination_account:'Synthetic destination',source_amount:100,destination_amount:100,source_currency:'USD',destination_currency:'USD',applied_exchange_rate:1,processed_by:'Synthetic user',status:voided?'ANULADA':'APROBADA',_actions:actions}]};
  else if(call.path==='/api/banking/transfers/1'&&call.method==='GET'){if(detailGate)await detailGate.promise;result={header:{...header,accreditation_date:accreditationDate,status:voided?'ANULADA':'APROBADA'},revision:'revision-fixture',_actions:actions,journal:{}};}
  else if(call.path==='/api/banking/transfers'&&call.method==='POST')result={transferId:2,transactionNumber:'SYNTHETIC-NEW',journalId:78};
  else if(call.path==='/api/banking/transfers/1'&&call.method==='PUT'){if(saveGate)await saveGate.promise;result={transferId:1,transactionNumber:header.transfer_number,journalId:77};}
  else if(call.path==='/api/banking/transfers/1/void'&&call.method==='POST'){if(voidGate)await voidGate.promise;voided=true;result={transferId:1,transactionNumber:header.transfer_number,status:'ANULADA',reversalJournalId:78};}
  else if(call.path.endsWith('/journal'))result={number:header.transfer_number,status:'CONTABILIZADO',date:header.transfer_date,lines:[]};
  else{assert.fail('Unexpected synthetic request '+call.method+' '+call.path);}
  await route.fulfill({json:result});
 });
 await page.goto(baseURL+'/bank-transfers.html');await page.locator('[data-transfer-action="view"]').waitFor();return{page,calls};
}
for(const width of[1500,390])test(`acciones visibles y consulta sin escrituras a ${width}px`,async t=>{
 const{page,calls}=await fixture(t,{width});
 const view=page.locator('[data-transfer-action="view"]');assert.equal(await view.isVisible(),true);assert.equal(await page.locator('[data-transfer-action="edit"]').count(),1);assert.equal(await page.locator('[data-transfer-action="void"]').count(),1);
 const box=await view.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'Sticky actions stay inside the viewport');
 await view.click();await page.locator('#transferModal').waitFor({state:'visible'});assert.equal(await page.locator('#sourceAmount').isDisabled(),true);assert.equal(await page.locator('#saveTransfer').isVisible(),false);assert.equal(await page.locator('#concept').inputValue(),header.concept);
 await page.locator('#viewTransferJournal').click();await page.locator('#journalTitle').filter({hasText:header.transfer_number}).waitFor();assert.equal(calls.some(c=>c.method==='PUT'||c.path.endsWith('/void')),false);
 if(width===1500){await page.locator('[data-close="journalModal"]').click();await page.locator('[data-close="transferModal"]').first().click();await mkdir('.task-tmp/transfer-actions-qa',{recursive:true});await page.screenshot({path:'.task-tmp/transfer-actions-qa/list.png',fullPage:true});}
});
test('editar usa PUT y revisión, conserva referencia, bloquea doble guardado y permite crear después',async t=>{
 const gate=deferred(),{page,calls}=await fixture(t,{saveGate:gate});await page.locator('[data-transfer-action="edit"]').click();await page.locator('#transferModal').waitFor({state:'visible'});
 assert.equal(await page.locator('#sourceAmount').isEnabled(),true);await page.locator('#concept').fill('Edited synthetic');await page.locator('#sourceAmount').click();await page.locator('#sourceAmount').fill('150');await page.locator('#destinationAmount').click();await page.locator('#destinationAmount').fill('150');await page.locator('#destinationAmount').blur();
 await page.locator('#saveTransfer').click();await page.waitForFunction(()=>document.getElementById('saveTransfer').disabled);await page.locator('#transferForm').evaluate(f=>f.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));
 assert.equal(calls.filter(c=>c.method==='PUT').length,1);assert.equal(calls.find(c=>c.method==='PUT').body.revision,'revision-fixture');assert.equal(calls.find(c=>c.method==='PUT').body.bankConfirmation,'KEEP-REFERENCE');assert.equal(calls.find(c=>c.method==='PUT').body.locationId,1);
 gate.release();await page.locator('#transferSuccess').waitFor({state:'visible'});await page.locator('#closeTransferSuccess').click();await page.locator('#newTransfer').click();assert.equal(await page.locator('#saveTransfer').isEnabled(),true);assert.equal(await page.locator('#sourceAmount').isEnabled(),true);assert.equal(await page.locator('#concept').inputValue().then(v=>v.includes('Edited synthetic')),false);
});

for(const width of[1500,390])test(`ubicación única seleccionada y creación conserva la dimensión a ${width}px`,async t=>{
 const{page,calls}=await fixture(t,{width});await page.locator('#newTransfer').click();
 assert.equal(await page.locator('#transferLocation').inputValue(),'1');
 const box=await page.locator('#transferLocation').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
 await page.locator('#sourceBank').selectOption('Synthetic bank');await page.locator('#sourceAccount').selectOption('5');await page.locator('#destinationBank').selectOption('Synthetic bank');await page.locator('#destinationAccount').selectOption('6');
 await page.locator('#sourceAmount').fill('25');await page.locator('#destinationAmount').fill('25');await page.locator('#destinationAmount').blur();await page.locator('#saveTransfer').click();await page.locator('#transferSuccess').waitFor({state:'visible'});
 assert.equal(calls.find(c=>c.path==='/api/banking/transfers'&&c.method==='POST').body.locationId,1);
});

test('varias ubicaciones requieren elegir y la consulta conserva la selección original',async t=>{
 const{page,calls}=await fixture(t,{locations:[...options.locations,{id:3,name:'Another local'}]});
 await page.locator('[data-transfer-action="view"]').click();await page.locator('#transferModal').waitFor({state:'visible'});assert.equal(await page.locator('#transferLocation').inputValue(),'1');assert.equal(await page.locator('#transferLocation').isDisabled(),true);
 await page.locator('[data-close="transferModal"]').first().click();await page.locator('#newTransfer').click();assert.equal(await page.locator('#transferLocation').inputValue(),'');
 await page.locator('#transferForm').evaluate(f=>f.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));assert.equal(calls.some(c=>c.path==='/api/banking/transfers'&&c.method==='POST'),false);assert.match(await page.locator('#formError').textContent(),/ubicación/);
 await page.locator('#transferLocation').selectOption('3');assert.equal(await page.locator('#transferLocation').inputValue(),'3');
});
test('anular requiere motivo, confirma una vez y conserva la fila como anulada',async t=>{
 const gate=deferred(),{page,calls}=await fixture(t,{voidGate:gate});await page.locator('[data-transfer-action="void"]').click();await page.locator('#voidTransferModal').waitFor({state:'visible'});assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);assert.equal(calls.some(c=>c.path.endsWith('/void')),false);
 await page.locator('#voidTransferReason').fill('Synthetic cancellation');assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);await page.locator('#voidTransferForm').evaluate(f=>f.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));assert.equal(calls.some(c=>c.path.endsWith('/void')),false);await page.locator('#voidTransferConfirmed').check();assert.equal(await page.locator('#confirmVoidTransfer').isEnabled(),true);await page.locator('#voidTransferConfirmed').uncheck();assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);await page.locator('#voidTransferConfirmed').check();await page.locator('#confirmVoidTransfer').click();assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);assert.equal(await page.locator('#voidTransferConfirmed').isDisabled(),true);await page.locator('#voidTransferForm').evaluate(f=>f.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));assert.equal(calls.filter(c=>c.path.endsWith('/void')).length,1);gate.release();
 await page.locator('#voidTransferModal').waitFor({state:'hidden'});await page.locator('.transfer-status').filter({hasText:'Anulada'}).waitFor();assert.equal(await page.locator('[data-transfer-action="edit"]').count(),0);assert.equal(await page.locator('[data-transfer-action="void"]').count(),0);assert.equal(await page.locator('[data-transfer-action="view"]').count(),1);
});
test('permisos de consulta y cambio de contexto mantienen las escrituras bloqueadas',async t=>{
 const{page,calls}=await fixture(t,{allowed:false});assert.equal(await page.locator('[data-transfer-action="edit"]').count(),0);assert.equal(await page.locator('[data-transfer-action="void"]').count(),0);await page.locator('[data-transfer-action="view"]').click();await page.locator('#transferModal').waitFor({state:'visible'});
 await page.evaluate(()=>{localStorage.setItem('nexo_company','2');dispatchEvent(new Event('focus'));});await page.locator('#transferForm').evaluate(f=>f.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));assert.equal(calls.some(c=>c.method==='PUT'||c.path.endsWith('/void')),false);
});

test('una consulta tardía no reemplaza una nueva transferencia abierta después',async t=>{
 const gate=deferred(),{page,calls}=await fixture(t,{detailGate:gate});await page.locator('[data-transfer-action="edit"]').click();await page.waitForFunction(()=>document.getElementById('message').textContent.includes('Cargando'));
 await page.locator('#newTransfer').click();gate.release();await page.locator('#transferModal').waitFor({state:'visible'});assert.equal(await page.locator('#transferEntryMode').textContent(),'NUEVA TRF_BAN');assert.equal(await page.locator('#sourceAccount').inputValue(),'');assert.equal(calls.some(c=>c.method==='PUT'),false);
});

test('acreditación sigue emisión hasta elegir otra fecha y vuelve al automático en una nueva transferencia',async t=>{
 const{page}=await fixture(t);await page.locator('#newTransfer').click();
 const emission=page.locator('#transferDate'),credit=page.locator('#accreditationDate');assert.equal(await credit.inputValue(),await emission.inputValue());
 await emission.fill('2026-12-20');await emission.dispatchEvent('change');assert.equal(await credit.inputValue(),'2026-12-20');
 await credit.fill('2026-12-25');await credit.dispatchEvent('change');await emission.fill('2026-12-21');await emission.dispatchEvent('change');assert.equal(await credit.inputValue(),'2026-12-25');
 await credit.fill('2026-12-21');await credit.dispatchEvent('change');await emission.fill('2026-12-22');await emission.dispatchEvent('change');assert.equal(await credit.inputValue(),'2026-12-22');
 await credit.fill('2026-12-26');await credit.dispatchEvent('change');await page.locator('[data-close="transferModal"]').first().click();await page.locator('#newTransfer').click();await emission.fill('2026-12-23');await emission.dispatchEvent('change');assert.equal(await credit.inputValue(),'2026-12-23');
});

test('edición conserva acreditación distinta guardada y sincroniza cuando ambas fechas eran iguales',async t=>{
 for(const savedDate of['2026-12-29','2026-12-30']){
  const{page}=await fixture(t,{accreditationDate:savedDate});await page.locator('[data-transfer-action="edit"]').click();await page.locator('#transferModal').waitFor({state:'visible'});
  assert.equal(await page.locator('#accreditationDate').inputValue(),savedDate);await page.locator('#transferDate').fill('2026-12-28');await page.locator('#transferDate').dispatchEvent('change');assert.equal(await page.locator('#accreditationDate').inputValue(),savedDate==='2026-12-29'?'2026-12-28':savedDate);
 }
});

for(const viewport of[{width:1200,height:810},{width:390,height:844}])test(`nueva transferencia elimina autoría anterior y mantiene fechas visibles a ${viewport.width}px`,async t=>{
 const{page}=await fixture(t,viewport);await page.locator('[data-transfer-action="view"]').click();await page.locator('#transferModal record-audit').waitFor();await page.locator('#transferModal record-audit').getByText('Synthetic author').waitFor();
 await page.locator('[data-close="transferModal"]').first().click();await page.locator('#newTransfer').click();assert.equal(await page.locator('#transferModal record-audit').count(),0);
 const assertDates=async()=>{for(const id of['transferDate','accreditationDate']){const field=page.locator('#'+id);assert.equal(await field.isEnabled(),true);assert.match(await field.inputValue(),/^\d{4}-\d{2}-\d{2}$/);const b=await field.boundingBox();assert.ok(b.y>=0&&b.y+b.height<=viewport.height,'Date must be inside the visible viewport');assert.equal(await field.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,'Date must not be clipped or covered');}};
 await assertDates();await page.locator('#transferForm .form-grid').evaluate(e=>e.scrollTop=e.scrollHeight);await assertDates();
 if(viewport.width===1200){await page.locator('#transferForm .form-grid').evaluate(e=>e.scrollTop=0);await mkdir('.task-tmp/transfer-actions-qa',{recursive:true});await page.screenshot({path:'.task-tmp/transfer-actions-qa/create-dates-visible.png',fullPage:true});}
});

for(const width of[1200,390])test(`confirmación de anulación accesible y reiniciada al reabrir a ${width}px`,async t=>{
 const{page}=await fixture(t,{width,height:844});await page.locator('[data-transfer-action="void"]').click();await page.locator('#voidTransferModal').waitFor({state:'visible'});
 const toggle=page.getByRole('switch');assert.equal(await toggle.isChecked(),false);await toggle.focus();await page.keyboard.press('Space');assert.equal(await toggle.isChecked(),true);assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);await page.locator('#voidTransferReason').fill('Synthetic cancellation');assert.equal(await page.locator('#confirmVoidTransfer').isEnabled(),true);
 const box=await page.locator('.transfer-void-dialog').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);assert.equal(await page.locator('#voidTransferModal').evaluate(e=>e.scrollWidth<=innerWidth),true);
 await mkdir('.task-tmp/transfer-actions-qa',{recursive:true});await page.screenshot({path:'.task-tmp/transfer-actions-qa/void-confirmation-'+width+'.png',fullPage:true});
 await page.locator('#voidTransferReason').fill('  ');assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);await page.locator('#voidTransferModal [data-close]').first().click();await page.locator('[data-transfer-action="void"]').click();await page.locator('#voidTransferModal').waitFor({state:'visible'});assert.equal(await toggle.isChecked(),false);assert.equal(await page.locator('#voidTransferReason').inputValue(),'');assert.equal(await page.locator('#confirmVoidTransfer').isDisabled(),true);
});

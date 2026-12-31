import assert from'node:assert/strict';
import {test}from'node:test';
import {expect}from'@playwright/test';
import {bankBrowserFixture}from'./lib/bank-browser-fixture.mjs';
async function fixture(t,{denied=false,fail=false,gate=null}={}){
 const{page,baseURL}=await bankBrowserFixture(t),calls=[];let saved=false;
 await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-location-admin');localStorage.setItem('nexo_company','24');localStorage.setItem('nexo_role','1');});
 await page.route('**/api/accounting/journal-view/2029/location-correction',async route=>{
  if(denied)return route.fulfill({status:403,json:{error:{message:'Administrator required'}}});
  if(route.request().method()==='POST'){
   calls.push(route.request().postDataJSON());if(gate)await gate;
   if(fail)return route.fulfill({status:409,json:{error:{message:'La partida cambió. Actualice los datos.'}}});
   saved=true;return route.fulfill({json:{success:true,journalId:2029,lineId:7474,locationId:5}});
  }
  return route.fulfill({json:{available:true,journalId:2029,journalNumber:'SYNTHETIC-PAYMENT',subsidiaryId:24,lines:[{id:7474,accountNumber:'615001',accountName:'Gastos no deducibles',note:'Synthetic expense line',locationId:saved?5:null,locationName:saved?'Jamaica':null,revision:(saved?'b':'a').repeat(32)}],locations:[{id:5,name:'Jamaica'}],history:saved?[{id:'synthetic',lineId:7474,locationName:'Jamaica',reason:'Synthetic audited correction'}]:[]}});
 });
 await page.goto(baseURL+'/');await page.setContent('<div class="actions"></div><p id="error"></p>');await page.addStyleTag({url:baseURL+'/journal-location-correction.css'});
 await page.evaluate(async()=>{const{installJournalLocationCorrection}=await import('/journal-location-correction.js');await installJournalLocationCorrection(2029);});
 return{page,calls};
}
async function review(page){await page.locator('#correctJournalLocation').click();await expect(page.locator('.journal-location-dialog')).toBeVisible();await page.locator('#journalLocationTarget').selectOption('5');await page.locator('#journalLocationReason').fill('Complete the missing Jamaica location for this expense.');}
test('review requires reason and acknowledgement, records exact line/revision and shows persisted location',async t=>{
 const{page,calls}=await fixture(t);await review(page);await expect(page.locator('#saveJournalLocation')).toBeDisabled();await page.locator('#journalLocationAck').check();await expect(page.locator('#saveJournalLocation')).toBeEnabled();await page.locator('#saveJournalLocation').click();await expect(page.locator('#journalLocationStatus')).toContainText('Ubicación actualizada');assert.equal(calls.length,1);assert.deepEqual(calls[0],{lineId:7474,locationId:5,revision:'a'.repeat(32),reason:'Complete the missing Jamaica location for this expense.',acknowledged:true});await expect(page.locator('#journalLocationCurrent')).toContainText('Jamaica');await expect(page.locator('#journalLocationHistory')).toContainText('Synthetic audited correction');await expect(page.locator('#saveJournalLocation')).toBeDisabled();
});
test('non-administrators receive no correction action',async t=>{const{page,calls}=await fixture(t,{denied:true});await expect(page.locator('#correctJournalLocation')).toHaveCount(0);assert.equal(calls.length,0);});
test('stale revision conflict shows error and requires a new explicit review',async t=>{
 const{page,calls}=await fixture(t,{fail:true});await review(page);await page.locator('#journalLocationAck').check();await page.locator('#saveJournalLocation').click();await expect(page.locator('#journalLocationStatus')).toContainText('La partida cambió');await expect(page.locator('#saveJournalLocation')).toBeDisabled();assert.equal(calls.length,1);
});
test('changing the active company closes the review without submitting',async t=>{
 const{page,calls}=await fixture(t);await review(page);await page.locator('#journalLocationAck').check();await page.evaluate(()=>{localStorage.setItem('nexo_company','3');window.dispatchEvent(new Event('storage'));});await expect(page.locator('.journal-location-dialog')).not.toBeVisible();await expect(page.locator('#correctJournalLocation')).toBeHidden();assert.equal(calls.length,0);
});
test('an in-flight correction cannot be submitted twice or dismissed before its result',async t=>{
 let release;const gate=new Promise(resolve=>release=resolve);t.after(()=>release());const{page,calls}=await fixture(t,{gate});await review(page);await page.locator('#journalLocationAck').check();await page.locator('#saveJournalLocation').click();await expect(page.locator('#saveJournalLocation')).toBeDisabled();await expect(page.locator('#cancelJournalLocation')).toBeDisabled();await page.keyboard.press('Escape');await expect(page.locator('.journal-location-dialog')).toBeVisible();assert.equal(calls.length,1);release();await expect(page.locator('#journalLocationStatus')).toContainText('Ubicación actualizada');
});

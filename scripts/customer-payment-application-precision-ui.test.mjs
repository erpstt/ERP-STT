import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
import {receiptOptions,receiptDetail} from './fixtures/customer-payment-ui-context.mjs';

for(const edit of [false,true])test(`customer receipt ${edit?'edit':'create'} accepts precise invoice and advance amounts without rounding the application`,{timeout:30000},async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);const writes=[],errors=[],alerts=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async dialog=>{alerts.push(dialog.message());await dialog.dismiss();});
 await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-application-precision');localStorage.setItem('nexo_company','1');});
 const data=structuredClone(receiptOptions),detail=structuredClone(receiptDetail),amount=1480.479123,advance=20.123456;
 data.invoices[0]={...data.invoices[0],balance:amount,editableBalance:amount,currentApplied:edit?1480.479:0};data.advances[0].available=advance;
 detail.applications[0].amount=1480.479;detail.advances=[];data.detail=detail;
 await page.route('**/api/**',route=>{const request=route.request(),path=new URL(request.url()).pathname;
  if(path==='/api/sales/customer-payments/options')return route.fulfill({json:data});
  if(path==='/api/sales/customer-payments/report')return route.fulfill({json:{access:data.access,rows:[{id:7,number:'COB-SYN',date:'2026-12-28',customer:'Cliente sintético',amount:1480.479,advanceTotal:0}]}});
  if(path==='/api/sales/customer-payments/save'||path==='/api/sales/customer-payments/7'){assert.equal(request.method(),edit?'PUT':'POST');writes.push(request.postDataJSON());return route.fulfill({json:{number:'COB-SYN-SAVED',total:amount,grossTotal:amount,advanceTotal:advance,cashTotal:amount-advance}});}
  assert.fail('Unexpected request: '+request.method()+' '+path);
 });
 await page.goto(baseURL+'/customer-payments.html');
 if(edit)await page.locator('[data-edit="7"]').click();else{await page.locator('#new').click();await page.locator('#customer').selectOption('900');await page.locator('#currency').selectOption('1');await page.locator('#account').selectOption('1');await page.locator('#date').fill('2026-12-28');await page.locator('#date').dispatchEvent('change');await page.locator('#reference').fill('SYN-PRECISE');}
 await expect(page.locator('#modal')).toBeVisible();const invoice=page.locator('.apply'),credit=page.locator('.advance-apply');
 await invoice.fill('1480.479');assert.equal(await invoice.evaluate(e=>e.validity.stepMismatch),false,'The three-decimal invoice value shown in the reported failure must be accepted');
 await invoice.fill(String(amount));assert.equal(await invoice.evaluate(e=>e.checkValidity()),true,'Full six-decimal invoice balance must be valid');
 await invoice.fill(String(amount+0.01));assert.equal(await invoice.evaluate(e=>e.checkValidity()),false,'Overapplication must remain blocked');
 await invoice.fill('-1');assert.equal(await invoice.evaluate(e=>e.checkValidity()),false,'Negative applications must remain blocked');
 await page.locator('[data-check]').check();await expect(invoice).toHaveValue(String(amount));assert.equal(await invoice.evaluate(e=>e.checkValidity()),true,'Select-all must preserve the full pending balance');
 await page.locator('[data-advance-check]').check();await expect(credit).toHaveValue(String(advance));assert.equal(await credit.evaluate(e=>e.checkValidity()),true,'Precise advance balances must be accepted too');
 await credit.fill(String(advance+0.01));assert.equal(await credit.evaluate(e=>e.checkValidity()),false,'Advance availability remains a hard maximum');await credit.fill(String(advance));
 assert.equal(await page.locator('#entry').evaluate(form=>form.checkValidity()),true);
 await page.locator('#save').click();await expect(page.locator('#modal')).toBeHidden();assert.equal(writes.length,1);assert.equal(writes[0].applications[0].amount,amount);assert.equal(writes[0].advances[0].amount,advance);assert.deepEqual(alerts,[]);assert.deepEqual(errors,[]);
});

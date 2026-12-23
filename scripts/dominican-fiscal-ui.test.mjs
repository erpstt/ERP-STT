import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
test('purchase capture saves centavos and retains optimistic version',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);let payload;
 await page.route('**/api/dominican-fiscal/*',async route=>{const p=route.request().postDataJSON();if(route.request().url().endsWith('/save')){payload=p;await route.fulfill({json:{version:4}});}else await route.fulfill({json:{applicable:true,version:3,number:'INV-1',documentDate:'2026-12-01',data:null}});});
 await page.goto(baseURL+'/dominican-fiscal.html?kind=purchase&id=1');await page.locator('#identity').fill('123456789');await page.locator('#ncf').fill('B0100000001');await page.locator('#goods').fill('100.25');await page.locator('#itbis').fill('18.05');await page.locator('#save').click();await page.getByRole('status').filter({hasText:'guardados correctamente'}).waitFor();assert.equal(payload.data.goods,10025);assert.equal(payload.data.itbis,1805);assert.equal(payload.version,3);assert.equal(payload.data.format,'606');
});
test('non Dominican subsidiary cannot open capture form',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);await page.route('**/api/dominican-fiscal/get',route=>route.fulfill({json:{applicable:false}}));await page.goto(baseURL+'/dominican-fiscal.html?kind=sale&id=1');await page.getByRole('alert').filter({hasText:'solo aplica'}).waitFor();assert.equal(await page.locator('#fiscal').isVisible(),false);
});

test('fiscal link waits for the native document and uses scoped read context',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);let calls=0;
 await page.route('**/supplier-invoice-view.html?id=1',route=>route.fulfill({contentType:'text/html',body:'<main><p id="error"></p></main><script type="module" src="/supplier-invoice-view.js"></script><script type="module" src="/dominican-fiscal-link.js"></script>'}));
 await page.route('**/supplier-invoice-view.js',route=>route.fulfill({contentType:'text/javascript',body:'export const loaded=true;'}));
 await page.route('**/api/dominican-fiscal/get?*',route=>{calls++;assert.equal(route.request().method(),'GET');return route.fulfill({json:{applicable:true,number:'INV-1'}});});
 await page.goto(baseURL+'/supplier-invoice-view.html?id=1');await page.getByRole('link',{name:'Completar / consultar datos fiscales'}).waitFor();assert.equal(calls,1);
});
test('native document failure does not start fiscal lookup',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);let calls=0;
 await page.route('**/supplier-invoice-view.html?id=1',route=>route.fulfill({contentType:'text/html',body:'<main><p id="error"></p></main><script type="module" src="/supplier-invoice-view.js"></script><script type="module" src="/dominican-fiscal-link.js"></script>'}));
 await page.route('**/supplier-invoice-view.js',route=>route.fulfill({contentType:'text/javascript',body:'document.getElementById("error").textContent="Documento no disponible";'}));
 await page.route('**/api/dominican-fiscal/get?*',route=>{calls++;return route.fulfill({json:{applicable:false}});});
 await page.goto(baseURL+'/supplier-invoice-view.html?id=1');await page.waitForLoadState('networkidle');assert.equal(calls,0);
});

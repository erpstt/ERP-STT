import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from '@playwright/test';
test('viáticos: filtros, importes parciales, revisión y selección segura',{timeout:30000},async t=>{
 const root=resolve('public'),server=createServer(async(req,res)=>{try{const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!path.startsWith(root+sep))throw Error();res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.css'?'text/css':'text/html');res.end(await readFile(path));}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage();const calls=[];
 await page.route('**/api/purchasing/travel-applications/**',route=>{
  const action=new URL(route.request().url()).pathname.split('/').pop(),payload=route.request().postDataJSON();calls.push({action,payload});
  const result=action==='options'?{canCreate:true,company:'Empresa A',accounts:[{id:1,name:'115001 Anticipos'}],payableAccounts:[{id:75,name:'211001 Proveedores'},{id:76,name:'211002 Intercompany'}],currencies:[{id:1,name:'USD'}],departments:[{id:2,name:'Operaciones'}],costCenters:[{id:1,name:'Centro A',departmentId:2}],invoiceTypes:['Viáticos']}:action==='invoices'?[{id:1,number:'FAC-001',supplier:'<img src=x onerror=alert(1)>',date:'2026-01-01',dueDate:'2026-02-01',balance:100},{id:2,number:'FAC-002',supplier:'Proveedor B',date:'2026-01-01',dueDate:'2026-02-01',balance:80}]:{id:7};return route.fulfill({json:result});
 });
 await page.goto(`http://127.0.0.1:${server.address().port}/travel-applications.html`);
 await page.locator('#payableAccount').selectOption('76');await page.locator('#currency').selectOption('1');await page.locator('#department').selectOption('2');await page.locator('#costCenter').selectOption('1');await page.locator('#invoiceType').selectOption('Viáticos');await page.locator('#search').click();await page.locator('#pick-1').waitFor();
 assert.equal(await page.locator('#rows img').count(),0);assert.equal(await page.locator('#amount-1').isDisabled(),true);
 await page.locator('#pick-1').check();await page.locator('#amount-1').fill('25.50');await page.locator('#account').selectOption('1');await page.locator('#date').fill('2026-11-30');await page.screenshot({path:'../travel-applications-preview.png',fullPage:true});await page.locator('#save').click();await page.locator('#confirm').click();await page.locator('#message').filter({hasText:'Aplicación #7 registrada'}).waitFor();
 const save=calls.find(x=>x.action==='save').payload;assert.deepEqual(save.applications,[{invoice_id:1,amount:25.5}]);assert.equal(save.department_id,'2');assert.equal(save.cost_center_id,'1');assert.equal(save.account_id,'1');assert.equal(save.payable_account_id,'76');assert.equal(calls.find(x=>x.action==='invoices').payload.payable_account_id,'76');assert.equal(save.date,'2026-11-30');assert.match(save.request_id,/^[a-f0-9-]{36}$/);
 await page.locator('#payableAccount').selectOption('');assert.equal(await page.locator('#save').isDisabled(),true);await page.locator('#department').selectOption('');assert.equal(await page.locator('#costCenter').isDisabled(),true);assert.equal(await page.locator('#save').isDisabled(),true);await page.locator('#search').click();await page.locator('#all').check();assert.match(await page.locator('#count').textContent(),/^2 /);
 await page.locator('#save').click();await page.locator('#confirm').click();await page.locator('#message').filter({hasText:'Aplicación #7 registrada'}).waitFor();const last=calls.filter(x=>x.action==='save').at(-1).payload;assert.equal(last.payable_account_id,null);assert.equal(last.department_id,null);assert.equal(last.cost_center_id,null);assert.equal(last.applications.length,2);
 await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=window.innerWidth),true);
});

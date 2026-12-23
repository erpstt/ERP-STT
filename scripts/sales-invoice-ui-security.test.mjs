import assert from'node:assert/strict';import{test}from'node:test';import{createServer}from'node:http';import{readFile}from'node:fs/promises';import{resolve,extname,sep}from'node:path';import{chromium}from'@playwright/test';import{salesContext,syntheticInvoice}from'./fixtures/sales-invoice-ui-context.mjs';
async function fixture(t,{deny=false,viewOnly=false,customerEmails=null,periods=null}={}){const root=resolve('public'),server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+sep))throw Error();res.setHeader('Content-Type',extname(p)==='.js'?'text/javascript':extname(p)==='.css'?'text/css':'text/html');res.end(await readFile(p));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));const b=await chromium.launch({headless:true});t.after(()=>b.close());const p=await b.newPage(),calls=[];await p.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-token');localStorage.setItem('nexo_company','1');localStorage.setItem('nexo_device_token','synthetic-device');});await p.route('**/api/**',async route=>{const r=route.request(),url=new URL(r.url());calls.push({path:url.pathname,query:url.searchParams.toString(),method:r.method(),body:r.postDataJSON()});if(url.pathname==='/api/sales/invoice-context'){if(deny){await route.fulfill({status:url.searchParams.get('action')==='edit'?409:403,json:{error:{message:'Acceso o edición protegidos.'}}});return;}const x=structuredClone(salesContext);if(periods!==null)x.periods=structuredClone(periods);if(customerEmails!==null)x.customers.forEach(c=>c.email=customerEmails);if(url.searchParams.has('id')){x.invoices=[syntheticInvoice];x.invoiceLines=[{line_id:1,invoice_id:15,product_id:1,account_id:403,quantity:2,unit_price:50,amount:100,tax_amount:0,gross_amount:100,tax_rate:0,service_country_id:1,service_month:'2026-10',note:'Synthetic memo',department_id:21,cost_center_id:31,class_id:41}];}if(viewOnly&&url.searchParams.get('action')==='view')x.access.canEdit=false;await route.fulfill({json:x});return;}if(url.pathname.endsWith('/email')){await route.fulfill({json:{status:'ENVIADO',recipient:customerEmails}});return;}if(url.pathname.endsWith('/pdf-line-unification')){await route.fulfill({json:{invoiceId:15,unifyLinesPdf:true,unifiedLineDescription:'Synthetic PDF'}});return;}if(url.pathname.startsWith('/api/sales/invoice-entry')){await route.fulfill({json:{invoiceId:15,journalId:33,transactionNumber:'FAC-00000015',total:100}});return;}await route.fulfill({json:[]});});return{page:p,calls,base:process.env.SALES_INVOICE_UI_URL||`http://127.0.0.1:${server.address().port}`};}
test('creacion sin permiso y edicion protegida fallan cerrado sin cargar catalogos globales',{timeout:45000},async t=>{const{page,calls,base}=await fixture(t,{deny:true});for(const suffix of['','?id=15']){await page.goto(base+'/sales-invoice-entry.html'+suffix);await page.waitForFunction(()=>document.getElementById('error').textContent.includes('protegidos'));assert.equal(await page.locator('#save').isDisabled(),true);}assert.ok(calls.every(c=>c.path==='/api/sales/invoice-context'&&c.method==='GET'));});
test('alta usa contexto acotado y guarda respaldos atomicos en una sola operacion simulada',{timeout:45000},async t=>{const{page,calls,base}=await fixture(t);await page.goto(base+'/sales-invoice-entry.html');await page.locator('#lines tr').first().waitFor();await page.selectOption('#customer','900');await page.selectOption('#term','1');await page.fill('#date','2026-10-15');await page.locator('#date').dispatchEvent('change');await page.selectOption('[data-k=product_id]','1');await page.fill('[data-k=quantity]','2');await page.selectOption('[data-k=service_country_id]','1');await page.click('#supportsTab');await page.fill('#salesSupportLinkName','Synthetic support');await page.fill('#salesSupportLinkUrl','https://example.invalid/support');await page.click('#addSalesSupportLink');await page.click('#save');await page.locator('#successModal:not([hidden])').waitFor();const writes=calls.filter(c=>c.method==='POST');assert.equal(writes.length,1);assert.equal(writes[0].path,'/api/sales/invoice-entry');assert.equal(writes[0].body.supports.length,1);assert.equal(writes[0].body.supports[0].support_url,'https://example.invalid/support');assert.ok(!calls.some(c=>c.path.includes('journal-supports')));assert.ok(calls.filter(c=>c.method==='GET').every(c=>['/api/sales/invoice-context','/api/dominican-fiscal/get'].includes(c.path)));});
test('editor y consulta usan factura elegida; preferencia PDF protegida y consulta sin edicion/correo',{timeout:45000},async t=>{const{page,calls,base}=await fixture(t,{viewOnly:true});await page.goto(base+'/sales-invoice-entry.html?id=15');await page.waitForFunction(()=>document.querySelector('h1').textContent.includes('FAC-00000015'));await page.check('#unifyPdfLines');await page.waitForFunction(()=>document.getElementById('unifyPdfStatus').textContent.includes('guardada'));await page.fill('#memo','Updated synthetic');await page.click('#save');await page.locator('#successModal:not([hidden])').waitFor();assert.ok(calls.some(c=>c.method==='PUT'&&c.path==='/api/sales/invoice-entry/15'));assert.ok(calls.some(c=>c.method==='PUT'&&c.path.endsWith('/pdf-line-unification')));await page.goto(base+'/sales-invoice-view.html?id=15');await page.locator('#invoice:not([hidden])').waitFor();assert.equal(await page.locator('#edit').isHidden(),true);assert.ok(calls.filter(c=>c.method==='GET').every(c=>['/api/sales/invoice-context','/api/dominican-fiscal/get'].includes(c.path)));assert.ok(!calls.some(c=>c.path.endsWith('/email')));});

test('la factura explica un período ausente o cerrado e impide enviar hasta que la fecha tenga período abierto',async t=>{
 const open={...salesContext.periods[0],start_date:'2026-10-01',end_date:'2026-10-31'};
 const closed={...open,fiscal_period_id:11,start_date:'2026-11-01',end_date:'2026-11-30',gl_closed:true};
 const {page,calls,base}=await fixture(t,{periods:[open,closed]});
 await page.goto(base+'/sales-invoice-entry.html');
 await page.locator('#lines tr').first().waitFor();
 await page.selectOption('#customer','900');
 await page.selectOption('#term','1');
 await page.selectOption('[data-k=product_id]','1');
 await page.selectOption('[data-k=service_country_id]','1');
 for(const [date,message] of [['2026-12-07',/no tiene un período contable/],['2026-11-15',/cerrado para Ventas o Libro Mayor/]]){
  await page.fill('#date',date);
  await page.locator('#date').dispatchEvent('change');
  assert.equal(await page.locator('#period').inputValue(),'');
  assert.match(await page.locator('#invoicePeriodHelp').innerText(),message);
  await page.click('#save');
  assert.match(await page.locator('#error').innerText(),message);
  assert.ok(calls.every(call=>call.method==='GET'));
 }
 await page.fill('#date','2026-10-15');
 await page.locator('#date').dispatchEvent('change');
 assert.equal(await page.locator('#period').inputValue(),'10');
 assert.equal(await page.locator('#invoicePeriodHelp').isHidden(),true);
 await page.click('#save');
 await page.locator('#successModal:not([hidden])').waitFor();
 const writes=calls.filter(call=>call.method==='POST');
 assert.equal(writes.length,1);
 assert.equal(writes[0].body.fiscal_period_id,'10');
});

test('invoice confirmation permits a recipient list and blocks invalid lists',async t=>{
 for(const [email,valid]of [['one@example.invalid;two@example.invalid',true],['one@example.invalid;bad',false]]){
  const{page,calls,base}=await fixture(t,{customerEmails:email});await page.goto(base+'/sales-invoice-view.html?id=15');await page.locator('#invoice:not([hidden])').waitFor();await page.click('#sendEmail');await page.locator('#emailDialog[open]').waitFor();assert.equal(await page.locator('#confirmEmail').isDisabled(),!valid);
  if(valid){assert.equal(await page.locator('#emailRecipient').innerText(),email);await page.click('#confirmEmail');await page.locator('#emailDialog').waitFor({state:'hidden'});assert.equal(calls.filter(c=>c.path.endsWith('/email')).length,1);}else assert.equal(calls.filter(c=>c.path.endsWith('/email')).length,0);
 }
});

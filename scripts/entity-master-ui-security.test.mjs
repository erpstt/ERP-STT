import assert from'node:assert/strict';import{test}from'node:test';import{createServer}from'node:http';import{readFile}from'node:fs/promises';import{resolve,extname,sep}from'node:path';import{chromium,expect}from'@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
test('dos maestros: concesion explicita, referencias multiempresa, revision y campos generados',{timeout:120000},async t=>{const root=resolve('public'),server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+sep))throw Error();res.setHeader('Content-Type',extname(p)==='.js'?'text/javascript':extname(p)==='.css'?'text/css':'text/html');res.end(await readFile(p));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));const b=await chromium.launch({headless:true});t.after(()=>b.close());const page=await b.newPage({viewport:{width:1900,height:1400}}),calls=[];let write=false,shared=false;
await page.route('**/api/**',async route=>{const r=route.request(),path=new URL(r.url()).pathname;calls.push({path,method:r.method(),payload:r.postDataJSON()});let json=[];const row={customer_id:1,supplier_id:1,customer_number:'CLI-SYN',supplier_number:'PROV-SYN',company_name:'Synthetic entity',customer_type:'Empresa',supplier_type:'Empresa',tax_id:'SYN',email:'synthetic@example.invalid',country_id:1,is_intercompany:false,credit_limit:0,envio_estado_cuenta_auto:false,applies_withholding:true,subsidiary_ids:[1,2],currency_ids:[1,2],withholding_rules:[{subsidiary_id:1,tax_code_id:10},{subsidiary_id:2,tax_code_id:20}],_revision:'SYNTHETIC',_actions:{canEdit:write&&!shared,canDelete:write&&!shared}};if(path==='/api/auth/turnstile-config')json={enabled:false};else if(path==='/api/entities/master/options')json={canView:true,canCreate:write,canEdit:write,canDelete:write,references:{'organization/subsidiaries':[{subsidiary_id:1,name:'Synthetic A',country_id:1},{subsidiary_id:2,name:'Synthetic B',country_id:2}],'core/currencies':[{currency_id:1,currency_code:'USD',name:'Synthetic dollar'},{currency_id:2,currency_code:'CRC',name:'Synthetic colon'}],'core/countries':[{country_id:1,name:'Synthetic country'}],'configuration/payment-terms':[],'organization/departments':[],'entities/employees':[],'banking/banks':[],'configuration/tax-codes':[{tax_code_id:10,code_name:'Synthetic A',is_withholding:true,tax_type_applies_to:'Ambos',subsidiary_ids:[1]},{tax_code_id:20,code_name:'Synthetic B',is_withholding:true,tax_type_applies_to:'Ambos',subsidiary_ids:[2]}]}};else if(path.startsWith('/api/entities/customers')||path.startsWith('/api/entities/suppliers'))json=r.method()==='GET'?[row]:row;await route.fulfill({json});});
await page.goto(process.env.ENTITY_MASTER_UI_URL||`http://127.0.0.1:${server.address().port}/index.html`);await page.waitForFunction(()=>document.getElementById('app')?.__vue_app__?._container?._vnode?.component?.proxy?.sessionReady);
for(const k of['customers','suppliers']){write=false;shared=false;await page.evaluate(async k=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.authenticated=true;vm.selectingCompany=false;vm.activeCompany={subsidiaryId:1,name:'Synthetic A'};vm.allowedCurrencyIds=[1];vm.activeRole={roleId:1,name:'Administrador'};vm.roleAccess={loaded:true,isAdmin:true,legacy:false,grants:{},modules:[]};vm.closeWorkspace();vm.currentModule='Entidades';vm.currentSection=vm.catalogs.find(c=>c.slug===k).title;await vm.loadCatalog();},k);for(const css of['.new-record:not(.catalog-export-button)','.icon-action.edit','.icon-action.delete'])assert.equal(await page.locator(css+':visible').count(),0,JSON.stringify({k,css,state:await page.evaluate(()=>{const v=document.getElementById('app').__vue_app__._container._vnode.component.proxy;return{section:v.currentSection,catalog:v.activeCatalog?.slug,flag:v.activeCatalog?.entityMaster,allow:v.activeCatalog?.allowCreate,error:v.tableError};}),calls:calls.slice(-4)}));write=true;await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;await vm.loadCatalog();await vm.openRecordForm(vm.rows[0]);});if(k==='customers'){const email=page.locator('[data-field-key="email"] input');assert.equal(await email.getAttribute('type'),'text');await email.fill('one@example.invalid;two@example.invalid');assert.equal(await email.evaluate(el=>el.checkValidity()),true);assert.match(await page.locator('[data-field-key="email"]').innerText(),/coma o punto y coma/);}if(k==='suppliers'){await page.evaluate(()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.selectEntityTab('banking');});for(const [key,value]of [['payment_account_type','Ahorros'],['secondary_payment_account_type','Corriente']]){const field=page.locator('[data-field-key="'+key+'"] select');assert.deepEqual(await field.locator('option').allTextContents(),['Seleccione el tipo de cuenta','Ahorros','Corriente']);assert.equal(await field.isVisible(),true);await field.selectOption(value);}}const refs=await page.evaluate(()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy,field=vm.activeCatalog.fields.find(f=>f.key==='currency_ids');return{currencies:vm.filteredReferenceOptions(field).map(x=>x.currency_id).sort((a,b)=>a-b),rules:vm.withholdingTaxes({subsidiary_id:'2'}).map(x=>x.tax_code_id)};});assert.deepEqual(refs,{currencies:[1,2],rules:[20]});await page.evaluate(async()=>{await document.getElementById('app').__vue_app__._container._vnode.component.proxy.submitRecord();});const patch=calls.filter(c=>c.method==='PATCH').at(-1);assert.equal(patch.payload._revision,'SYNTHETIC');if(k==='suppliers'){assert.equal(patch.payload.payment_account_type,'Ahorros');assert.equal(patch.payload.secondary_payment_account_type,'Corriente');}if(k==='customers')assert.equal(patch.payload.email,'one@example.invalid;two@example.invalid');assert.equal(patch.payload.withholding_rules.length,2);assert.equal(patch.payload.customer_number,undefined);assert.equal(patch.payload.supplier_number,undefined);await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.requestDelete(vm.rows[0]);await vm.confirmDelete();});assert.equal(calls.filter(c=>c.method==='DELETE').at(-1)?.payload._revision,'SYNTHETIC');await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;await vm.openRecordForm();for(const f of vm.activeCatalog.fields){if(f.readOnly)continue;vm.recordDialog.values[f.key]=f.type==='multi-reference'?[1,2]:f.type==='boolean'?false:f.type==='number'?(f.key==='credit_limit'?0:f.key==='country_id'?1:''):f.key.endsWith('_type')?'Empresa':f.key==='email'?'synthetic@example.invalid':/^(?:secondary_)?payment_(?:iban|account_number)$/.test(f.key)?'':'Synthetic new';}vm.recordDialog.values.withholding_rules=[];await vm.submitRecord();});assert.ok(calls.some(c=>c.method==='POST'&&c.path==='/api/entities/'+k));shared=true;await page.evaluate(async()=>{await document.getElementById('app').__vue_app__._container._vnode.component.proxy.loadCatalog();});assert.equal(await page.locator('.icon-action.edit:visible').count(),0);assert.equal(await page.locator('.icon-action.delete:visible').count(),0);}
assert.equal(calls.filter(c=>c.method==='PATCH').length,2);assert.equal(calls.filter(c=>c.method==='DELETE').length,2);assert.ok(!calls.some(c=>c.path==='/api/configuration/tax-codes'));});

test('cuentas de proveedores incluyen tipo y orden bancario comprensible',async()=>{
 const source=await readFile('public/app.js','utf8'),html=await readFile('public/index.html','utf8');
 for(const key of ['payment_account_type','secondary_payment_account_type'])assert.ok(source.includes("key:'"+key+"',label:'Tipo de cuenta',type:'text',options:['Ahorros','Corriente']"));
 assert.ok(source.includes("keys=['bank_id','currency_id','account_type','account_number','iban']"));
 assert.ok(html.includes('v-else-if="field.options"'));assert.ok(html.includes('Seleccione el tipo de cuenta'));
});

test('edición de clientes muestra los datos primero y conserva el borrador al consultar la ficha fiscal',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);
 const row={
  customer_id:41,customer_number:'CLI-PRUEBA',customer_type:'Empresa',company_name:'Cliente de prueba',tax_id:'3101000041',
  email:'cliente@example.invalid',country_id:1,credit_limit:1250,subsidiary_ids:[1],currency_ids:[1],
  withholding_rules:[],_revision:'revision-cliente',_actions:{canEdit:true,canDelete:false}
 };
 const writes=[];
 await page.route('**/api/**',async route=>{
  const request=route.request();
  const path=new URL(request.url()).pathname;
  if(request.method()==='PATCH'||path.endsWith('/profile-save'))writes.push({path,data:request.postDataJSON()});
  let payload=[];
  if(path==='/api/auth/turnstile-config')payload={enabled:false};
  if(path==='/api/entities/customers')payload=[row];
  if(path==='/api/entities/customers/41')payload=row;
  if(path==='/api/entities/master/options')payload={
   canView:true,canEdit:true,canCreate:true,references:{
    'core/countries':[{country_id:1,name:'Costa Rica'}],
    'organization/subsidiaries':[{subsidiary_id:1,name:'Sociedad de prueba',country_id:1}],
    'core/currencies':[{currency_id:1,currency_code:'CRC',name:'Colón costarricense'}]
   }
  };
  if(path.endsWith('/availability'))payload={enabled:true,id:1};
  if(path.endsWith('/profiles'))payload=[{id:41,name:row.company_name,identification:row.tax_id,data:{}}];
  if(path.endsWith('/profile-save'))payload={ok:true};
  await route.fulfill({json:payload});
 });
 await page.goto(baseURL+'/index.html');
 await page.waitForFunction(()=>document.getElementById('app')?.__vue_app__?._container?._vnode?.component?.proxy?.sessionReady);
 await page.evaluate(async ()=>{
  const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  vm.authenticated=true;
  vm.selectingCompany=false;
  vm.activeCompany={subsidiaryId:1,name:'Sociedad de prueba'};
  vm.activeRole={roleId:1,name:'Administrador'};
  vm.roleAccess={loaded:true,isAdmin:true,legacy:false,grants:{},modules:[]};
  vm.closeWorkspace();
  vm.currentModule='Entidades';
  vm.currentSection='Clientes';
  await vm.loadCatalog();
  vm.electronicCompany=1;
 });
 await page.getByRole('button',{name:'Editar registro'}).click();
 const dialog=page.getByRole('dialog',{name:'Editar cliente'});
 const details=dialog.getByRole('tab',{name:'Datos del cliente'});
 const fiscal=dialog.getByRole('tab',{name:'Ficha fiscal CR'});
 const audit=dialog.getByRole('tab',{name:'Autoría'});
 const name=dialog.getByRole('textbox',{name:/^Nombre/});
 const save=dialog.getByRole('button',{name:'Guardar cambios'});
 await expect(details).toHaveAttribute('aria-selected','true');
 await expect(dialog.getByRole('heading',{name:'Identificación y contacto'})).toBeVisible();
 await expect(dialog.getByRole('heading',{name:'Crédito y operación'})).toBeVisible();
 await expect(dialog.getByRole('textbox',{name:'Dirección',exact:true})).toHaveJSProperty('tagName','TEXTAREA');
 await expect(name).toBeInViewport();
 await name.fill('Cliente actualizado');
 await details.focus();
 await details.press('ArrowRight');
 await expect(fiscal).toBeFocused();
 await expect(fiscal).toHaveAttribute('aria-selected','true');
 const frame=dialog.frameLocator('iframe[title="Ficha fiscal CR"]');
 await expect(frame.getByLabel('Número de identificación')).toHaveValue(row.tax_id);
 await frame.getByLabel('Tipo de identificación').selectOption('02');
 await frame.getByRole('button',{name:'Guardar ficha fiscal'}).click();
 await expect(frame.getByText('Ficha fiscal guardada.')).toBeVisible();
 assert.equal(writes[0].data.kind,'customer');
 assert.equal(writes[0].data.data.tipoIdentificacion,'02');
 await audit.click();
 await expect(dialog.getByRole('tabpanel',{name:'Autoría'}).locator('record-audit')).toBeVisible();
 await details.click();
 await expect(name).toHaveValue('Cliente actualizado');
 await page.setViewportSize({width:390,height:720});
 await expect(save).toBeInViewport();
 assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
 await save.click();
 await expect(dialog).toBeHidden();
 assert.equal(writes[1].path,'/api/entities/customers/41');
 assert.equal(writes[1].data.company_name,'Cliente actualizado');
 assert.equal(writes[1].data._revision,row._revision);
});

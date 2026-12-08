import assert from 'node:assert/strict';import{test}from'node:test';import{createServer}from'node:http';import{readFile}from'node:fs/promises';import{resolve,extname,sep}from'node:path';import{chromium}from'@playwright/test';
test('maestros de inventario: edición de empresas para productos y controles de acceso',{timeout:120000},async t=>{
 const root=resolve('public'),server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+sep))throw Error();res.setHeader('Content-Type',extname(p)==='.js'?'text/javascript':extname(p)==='.css'?'text/css':'text/html');res.end(await readFile(p));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1900,height:1400}}),calls=[];
 const options={'organization/subsidiaries':[{subsidiary_id:1,name:'Synthetic company',country_id:1}],'inventory/products':[{product_id:1,item_code:'SYN',display_name:'Synthetic'}],'inventory/item-types':[{item_type_id:1,type_code:'SYN',type_name:'Synthetic'}],'configuration/uom':[{uom_id:1,name:'Synthetic'}],'inventory/product-categories':[],'inventory/product-brands':[],'organization/locations':[{location_id:1,name:'Synthetic'}],'inventory/warehouse-locations':[{warehouse_location_id:1,zone_name:'Synthetic'}],'inventory/bins':[],'entities/suppliers':[{supplier_id:1,company_name:'Synthetic'}],'core/countries':[{country_id:1,name:'Synthetic'}],'accounting/chart-accounts':[{account_id:203,account_number:'SYN',account_name:'Synthetic',category:'Costo',subsidiary_ids:[1]}]};
 const productOptions={...options,
  'organization/subsidiaries':[...options['organization/subsidiaries'],{subsidiary_id:2,name:'Second company',country_id:1}],
  'accounting/chart-accounts':options['accounting/chart-accounts'].map(account=>({...account,subsidiary_ids:[1,2]}))
 };
 await page.route('**/api/**',async route=>{const request=route.request(),url=new URL(request.url()),path=url.pathname;calls.push({path,method:request.method(),payload:request.postDataJSON()});let json=[];if(path==='/api/auth/turnstile-config')json={enabled:false};else if(path==='/api/inventory/master-options')json=url.searchParams.get('catalog')==='products'?productOptions:options;else if(path.startsWith('/api/inventory/')||path==='/api/organization/locations')json=[false,true].map((editable,i)=>({id:i+1,product_id:i+1,location_id:i+1,warehouse_location_id:i+1,bin_id:i+1,image_id:i+1,barcode_id:i+1,display_name:editable?'Own synthetic':'Shared synthetic',name:editable?'Own synthetic':'Shared synthetic',item_code:'SYN',_master_editable:editable,_company_revision:'fixture-revision',subsidiary_ids:[1],item_type_id:1,uom_id:1,product_usage:'Compra',purchase_account_id:203,is_active:true,average_cost:50}));await route.fulfill({json});});
 await page.goto(process.env.INVENTORY_MASTER_UI_URL||`http://127.0.0.1:${server.address().port}/index.html`);await page.waitForFunction(()=>document.getElementById('app')?.__vue_app__?._container?._vnode?.component?.proxy?.sessionReady);
 for(const slug of['products','product-subsidiaries','product-suppliers','product-images','barcodes','warehouse-locations','bins','item-location-configurations']){
 const before=calls.length;await page.evaluate(async slug=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.authenticated=true;vm.selectingCompany=false;vm.activeCompany={subsidiaryId:1,name:'Synthetic company'};vm.activeRole={roleId:1,name:'Administrador'};vm.roleAccess={loaded:true,isAdmin:true,legacy:false,grants:{},modules:[]};vm.closeWorkspace();vm.currentModule=slug==='locations'?'Organización':'Inventario';vm.currentSection=vm.catalogs.find(c=>c.slug===slug&&(slug==='locations'?c.apiRoot==='organization':c.apiRoot==='inventory')).title;await vm.loadCatalog();},slug);
 const caption=slug==='products'?'Edite el producto para seleccionar las empresas que pueden utilizarlo.':'Mantenimiento de la subsidiaria activa. Los maestros compartidos y sus asignaciones requieren mantenimiento central autorizado.';
 await page.getByText(caption,{exact:true}).waitFor();assert.equal(await page.locator('.icon-action.delete:visible').count(),0);assert.equal(await page.locator('.icon-action.edit:visible').count(),slug==='product-subsidiaries'?0:1);if(slug==='product-subsidiaries')assert.equal(await page.locator('.new-record:visible').count(),0);const added=calls.slice(before);assert.ok(added.some(c=>c.path==='/api/inventory/master-options'));assert.ok(added.every(c=>c.path==='/api/inventory/master-options'||c.path===`/api/${slug==='locations'?'organization':'inventory'}/${slug}`));
 const count=calls.length;const error=await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.recordDialog={open:false,mode:'form',id:1,values:{},label:''};await vm.submitRecord();return vm.dialogError;});assert.match(error,/central/);assert.equal(calls.length,count);
 if(slug==='products'){
  await page.evaluate(()=>{
   document.getElementById('app').__vue_app__._container._vnode.component.proxy.electronicCompany=1;
  });
  await page.locator('.icon-action.edit:visible').click();
  const editor=page.getByRole('dialog',{name:'Editar producto'});
  const fields=editor.locator('.product-editor-fields');
  const companies=editor.locator('.product-editor-companies');
  const save=editor.getByRole('button',{name:'Guardar cambios'});
  const fieldBox=await fields.boundingBox();
  const companyBox=await companies.boundingBox();
  assert.ok((await editor.boundingBox()).width>=1000);
  assert.ok(fieldBox.x+fieldBox.width<companyBox.x);
  const fiscal=editor.locator('.record-fiscal-profile');
  assert.equal(await fiscal.getAttribute('open'),null);
  await fiscal.getByText('Ficha fiscal CR').click();
  assert.match(await fiscal.locator('iframe').getAttribute('src'),/entity=product&entityId=2&embedded=1/);
  await fiscal.getByText('Ficha fiscal CR').click();
  assert.equal(await editor.locator('.product-editor-details details[open]').count(),0);

  assert.ok(await page.getByRole('checkbox',{name:'Synthetic company',exact:true}).isChecked());
  await page.getByRole('checkbox',{name:'Second company',exact:true}).check();
  await page.setViewportSize({width:390,height:720});
  const mobileFieldBox=await fields.boundingBox();
  assert.ok(mobileFieldBox.y+mobileFieldBox.height<(await companies.boundingBox()).y);
  const mobileSaveBox=await save.boundingBox();
  assert.ok(mobileSaveBox.y+mobileSaveBox.height<=720);
  assert.ok(await editor.evaluate(node=>node.scrollWidth<=node.clientWidth));
  await editor.getByRole('textbox',{name:/^Nombre/}).fill('Updated synthetic');
  await save.click();
  await editor.waitFor({state:'hidden'});
  await page.setViewportSize({width:1900,height:1400});
  const write=calls.filter(c=>c.method==='PATCH').at(-1);
  assert.ok(write);
  assert.equal(write.payload.item_code,undefined);
  assert.equal(write.payload._master_editable,undefined);
  assert.equal(write.payload._company_revision,'fixture-revision');
  assert.deepEqual(write.payload.subsidiary_ids,[1,2]);
 }
 }
 assert.ok(!calls.some(c=>c.method==='DELETE'));
});

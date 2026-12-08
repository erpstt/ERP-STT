import assert from'node:assert/strict';import{test}from'node:test';import{createServer}from'node:http';import{readFile}from'node:fs/promises';import{resolve,extname,sep}from'node:path';import{chromium}from'@playwright/test';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
test('cuatro catalogos fiscales: permiso explicito, acciones por registro y revision en editar/eliminar',{timeout:120000},async t=>{const root=resolve('public'),server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+sep))throw Error();res.setHeader('Content-Type',extname(p)==='.js'?'text/javascript':extname(p)==='.css'?'text/css':'text/html');res.end(await readFile(p));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));const b=await chromium.launch({headless:true});t.after(()=>b.close());const page=await b.newPage({viewport:{width:1900,height:1400}}),calls=[];let write=false,shared=false;
await page.route('**/api/**',async route=>{const r=route.request(),path=new URL(r.url()).pathname;calls.push({path,method:r.method(),payload:r.postDataJSON()});let json=[];const row={tax_agency_id:1,tax_type_id:1,tax_code_id:1,tax_group_id:1,agency_name:'Synthetic agency',type_name:'Synthetic type',code_name:'Synthetic code',group_name:'Synthetic group',group_code:'SYN',country_id:1,subsidiary_id:1,subsidiary_ids:[1],applies_to:'Ambos',is_indirect_tax:false,is_withholding:false,is_purchase_creditable:true,is_import_tax:false,rate_percentage:13,_revision:'SYNTHETIC',_actions:{canEdit:write&&!shared,canDelete:write&&!shared}};if(path==='/api/auth/turnstile-config')json={enabled:false};else if(path==='/api/configuration/tax-catalog/options')json={canView:true,canCreate:write,canEdit:write,canDelete:write,references:{'core/countries':[{country_id:1,name:'Synthetic country'}],'organization/subsidiaries':[{subsidiary_id:1,country_id:1,name:'Synthetic company'}],'configuration/tax-agencies':[row],'configuration/tax-types':[row],'accounting/chart-accounts':[]}};else if(path.startsWith('/api/configuration/tax-'))json=r.method()==='GET'?[row]:row;await route.fulfill({json});});
await page.goto(process.env.TAX_CATALOG_UI_URL||`http://127.0.0.1:${server.address().port}/index.html`);await page.waitForFunction(()=>document.getElementById('app')?.__vue_app__?._container?._vnode?.component?.proxy?.sessionReady);
for(const slug of['tax-agencies','tax-types','tax-codes','tax-groups']){write=false;shared=false;await page.evaluate(async slug=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.authenticated=true;vm.selectingCompany=false;vm.activeCompany={subsidiaryId:1,name:'Synthetic company',countryId:1};vm.activeRole={roleId:1,name:'Administrador'};vm.roleAccess={loaded:true,isAdmin:true,legacy:false,grants:{},modules:[]};vm.closeWorkspace();vm.currentModule='Configuración';vm.currentSection=vm.catalogs.find(c=>c.slug===slug).title;await vm.loadCatalog();},slug);for(const css of['.new-record','.icon-action.edit','.icon-action.delete'])assert.equal(await page.locator(css+':visible').count(),0);const before=calls.length;await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.recordDialog={open:false,mode:'form',id:null,values:{},label:''};await vm.submitRecord();await vm.confirmDelete();});assert.equal(calls.length,before);write=true;await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;await vm.loadCatalog();});assert.equal(await page.locator('.new-record:visible').count(),1);assert.equal(await page.locator('.icon-action.edit:visible').count(),1);await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;await vm.openRecordForm(vm.rows[0]);await vm.submitRecord();});assert.equal(calls.filter(c=>c.method==='PATCH').at(-1)?.payload._revision,'SYNTHETIC',JSON.stringify({slug,calls:calls.filter(c=>['PATCH','POST','DELETE'].includes(c.method)),dialog:await page.evaluate(()=>document.getElementById('app').__vue_app__._container._vnode.component.proxy.recordDialog)}));await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;vm.requestDelete(vm.rows[0]);await vm.confirmDelete();});assert.equal(calls.filter(c=>c.method==='DELETE').at(-1)?.payload._revision,'SYNTHETIC',JSON.stringify({slug,calls:calls.filter(c=>c.method==='DELETE'),dialog:await page.evaluate(()=>document.getElementById('app').__vue_app__._container._vnode.component.proxy.recordDialog)}));await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;await vm.openRecordForm();for(const field of vm.activeCatalog.fields){vm.recordDialog.values[field.key]=field.reference==='accounting/chart-accounts'?'':field.type==='multi-reference'?[1]:field.type==='boolean'?false:field.type==='number'?1:'Synthetic new';}await vm.submitRecord();});assert.ok(calls.some(c=>c.method==='POST'&&c.path==='/api/configuration/'+slug),'Creation must reach the protected service');shared=true;await page.evaluate(async()=>{const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;await vm.loadCatalog();});assert.equal(await page.locator('.icon-action.edit:visible').count(),0);assert.equal(await page.locator('.icon-action.delete:visible').count(),0);}
assert.equal(calls.filter(c=>c.method==='PATCH').length,4);assert.equal(calls.filter(c=>c.method==='DELETE').length,4);});

test('tipos fiscales permiten grupos 214 y 215 y excluyen cuentas ajenas o inactivas',async()=>{
 const source=await readFile('public/app.js','utf8');
 const catalog=source.split("{slug:'tax-types',")[1].split("{slug:'tax-codes',")[0];
 const match=catalog.match(/key:'liability_account_id'[\s\S]*?optionFilter:(\{[^}]+\})/);assert.ok(match);
 const filter=Function('return ('+match[1]+')')();
 const matches=account=>Object.entries(filter).every(([key,allowed])=>(Array.isArray(allowed)?allowed:[allowed]).some(value=>String(account[key])===String(value)));
 for(const code of ['214','215'])assert.equal(matches({level:4,is_inactive:false,account_group_code:code}),true);
 for(const account of [{level:4,is_inactive:false,account_group_code:'117'},{level:3,is_inactive:false,account_group_code:'214'},{level:4,is_inactive:true,account_group_code:'214'}])assert.equal(matches(account),false);
});

test('tax code editor groups fiscal fields, searches subsidiaries and keeps actions visible on mobile',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t,{viewport:{width:1280,height:840}});
  const row={
    tax_code_id:7,code_name:'CR-IVA-PRUEBA',country_id:1,tax_agency_id:11,tax_type_id:12,
    rate_percentage:13,tax_treatment:'Gravado',is_withholding:false,is_purchase_creditable:true,is_import_tax:false,
    subsidiary_ids:[1],_revision:'synthetic-revision',_actions:{canEdit:true,canDelete:false}
  };
  const references={
    'core/countries':[{country_id:1,name:'Costa Rica'},{country_id:2,name:'Jamaica'}],
    'organization/subsidiaries':[
      {subsidiary_id:1,country_id:1,name:'Primera subsidiaria'},
      {subsidiary_id:2,country_id:1,name:'Café Operaciones'},
      {subsidiary_id:3,country_id:2,name:'Subsidiaria extranjera'}
    ],
    'configuration/tax-agencies':[{tax_agency_id:11,country_id:1,agency_name:'Agencia de prueba'}],
    'configuration/tax-types':[{tax_type_id:12,country_id:1,type_name:'IVA de prueba'}]
  };
  const saves=[];
  await page.route('**/api/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    let json=[];
    if(path==='/api/auth/turnstile-config')json={enabled:false};
    if(path==='/api/electronic-invoicing/availability')json={enabled:true,id:1};
    if(path==='/api/configuration/tax-catalog/options')json={canView:true,canEdit:true,references};
    if(path==='/api/configuration/tax-codes')json=[row];
    if(path==='/api/configuration/tax-codes/7'&&request.method()==='PATCH'){
      saves.push(request.postDataJSON());
      json=row;
    }
    return route.fulfill({json});
  });
  await page.goto(baseURL+'/index.html');
  await page.waitForFunction(()=>document.getElementById('app')?.__vue_app__?._container?._vnode?.component?.proxy?.sessionReady);
  await page.evaluate(async()=>{
    const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    vm.authenticated=true;
    vm.selectingCompany=false;
    vm.activeCompany={subsidiaryId:1,name:'Primera subsidiaria',countryId:1};
    vm.activeRole={roleId:1,name:'Administrador'};
    vm.roleAccess={loaded:true,isAdmin:true,legacy:false,grants:{},modules:[]};
    vm.closeWorkspace();
    vm.currentModule='Configuración';
    vm.currentSection='Códigos de impuesto';
    await vm.loadCatalog();
    vm.electronicCompany=1;
  });
  await page.locator('.icon-action.edit:visible').click();
  const modal=page.getByRole('dialog',{name:'Editar código de impuesto'});
  const identity=modal.getByRole('group',{name:'Identificación fiscal'});
  const calculation=modal.getByRole('group',{name:'Cálculo y aplicación'});
  const companies=modal.getByRole('group',{name:'Subsidiarias donde aplica'});
  const save=modal.getByRole('button',{name:'Guardar cambios'});
  const rate=calculation.getByRole('spinbutton',{name:/Tasa/});
  await expect(identity.getByRole('textbox',{name:/Código/})).toHaveValue(row.code_name);
  await expect(rate).toHaveValue('13');
  assert.ok((await modal.boundingBox()).width>=950);
  const desktopIdentity=await identity.boundingBox();
  assert.ok(desktopIdentity.x+desktopIdentity.width<(await companies.boundingBox()).x);

  const withholding=calculation.getByRole('switch',{name:'Es retención'});
  await expect(calculation.getByLabel(/Base de cálculo/)).toHaveCount(0);
  await withholding.press('Space');
  await expect(withholding).toBeChecked();
  await expect(calculation.getByLabel(/Base de cálculo/)).toBeVisible();
  await expect(calculation.getByLabel(/Momento de aplicación/)).toBeVisible();
  await expect(calculation.getByRole('switch',{name:'Genera crédito fiscal en compras'})).toHaveCount(0);
  await calculation.getByText('Es retención',{exact:true}).click();
  await expect(withholding).not.toBeChecked();
  await expect(calculation.getByRole('switch',{name:'Genera crédito fiscal en compras'})).toBeChecked();

  const search=companies.getByRole('searchbox',{name:'Buscar subsidiaria'});
  await expect(companies.getByRole('checkbox',{name:'Subsidiaria extranjera'})).toHaveCount(0);
  await search.fill('cafe');
  await search.press('Enter');
  assert.equal(saves.length,0);
  await expect(companies.getByRole('checkbox',{name:'Primera subsidiaria'})).toHaveCount(0);
  await companies.getByRole('checkbox',{name:'Café Operaciones'}).check();
  await expect(companies.getByText('2 de 2',{exact:true})).toBeVisible();
  await search.clear();
  await expect(companies.getByRole('checkbox',{name:'Primera subsidiaria'})).toBeChecked();

  const fiscal=modal.locator('.record-fiscal-profile');
  await expect(fiscal).not.toHaveAttribute('open','');
  await fiscal.getByText('Ficha fiscal CR').click();
  await expect(fiscal.locator('iframe')).toHaveAttribute('src',/entity=tax&entityId=7&embedded=1/);
  await fiscal.getByText('Ficha fiscal CR').click();
  await expect(modal.locator('summary').filter({hasText:'Autoría del registro'})).toBeVisible();

  await page.setViewportSize({width:390,height:720});
  const mobileCalculation=await calculation.boundingBox();
  assert.ok(mobileCalculation.y+mobileCalculation.height<(await companies.boundingBox()).y);
  const mobileSave=await save.boundingBox();
  assert.ok(mobileSave.y+mobileSave.height<=720);
  assert.ok(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth));
  await rate.fill('0.5');
  await save.click();
  await expect(modal).toBeHidden();
  assert.equal(saves.length,1);
  assert.equal(saves[0].rate_percentage,0.5);
  assert.deepEqual(saves[0].subsidiary_ids,[1,2]);
  assert.equal(saves[0]._revision,'synthetic-revision');
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';

test('customer detail groups the record and keeps related information and actions accessible',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t,{viewport:{width:1280,height:820}});
  const customer={customer_id:17,customer_number:'CLI-00000017',customer_type:'Empresa',company_name:'Cliente de prueba',
    tax_id:'3-101-000017',country_id:1,email:'rebotes@example.test; cobros@example.test',phone:null,
    is_intercompany:true,sales_representative_id:3,department_id:7,payment_term_id:5,credit_limit:10000,
    envio_estado_cuenta_auto:false,applies_withholding:false,address:'San José',comments:'Enviar el detalle al departamento de compras.',
    subsidiary_ids:[1,2],currency_ids:[1],_revision:'synthetic',_actions:{canEdit:true}};
  const references={
    'core/countries':[{country_id:1,name:'Costa Rica'}],
    'entities/employees':[{employee_id:3,first_name:'Ana',last_name:'Pruebas',is_sales_representative:true}],
    'organization/departments':[{department_id:7,name:'Servicios',type:'Cliente'}],
    'configuration/payment-terms':[{term_id:5,term_name:'Neto 30'}],
    'organization/subsidiaries':[{subsidiary_id:1,name:'Subsidiaria activa'},{subsidiary_id:2,name:'Segunda subsidiaria'}],
    'core/currencies':[{currency_id:1,name:'Colón costarricense'}]
  };
  const writes=[];
  await page.route('**/api/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    let json=[];
    if(request.method()!=='GET'&&path==='/api/entities/customers/17')writes.push(request.method());
    if(path==='/api/auth/turnstile-config')json={enabled:false};
    if(path==='/api/entities/master/options')json={canView:true,canEdit:true,references};
    if(path==='/api/entities/customers')json=[customer];
    if(path==='/api/organization/cost-centers')json=[
      {cost_center_id:1,code:'C-01',name:'Servicios locales',customer_id:17,subsidiary_id:1},
      {cost_center_id:2,code:'C-02',name:'Centro de otra subsidiaria',customer_id:17,subsidiary_id:2},
      {cost_center_id:3,code:'C-03',name:'Centro de otro cliente',customer_id:18,subsidiary_id:1}
    ];
    return route.fulfill({json});
  });
  await page.goto(baseURL+'/index.html');
  await page.waitForFunction(()=>document.getElementById('app')?.__vue_app__?._container?._vnode?.component?.proxy?.sessionReady);
  await page.evaluate(async()=>{
    const app=document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    app.authenticated=true;
    app.selectingCompany=false;
    app.activeCompany={subsidiaryId:1,name:'Subsidiaria activa',countryId:1};
    app.activeRole={roleId:1,name:'Administrador'};
    app.roleAccess={loaded:true,isAdmin:true,legacy:false,grants:{},modules:[]};
    app.closeWorkspace();
    app.currentModule='Entidades';
    app.currentSection='Clientes';
    await app.loadCatalog();
    app.electronicCompany=1;
  });

  const view=page.getByRole('button',{name:'Ver cliente',exact:true});
  await view.click();
  const dialog=page.getByRole('dialog',{name:customer.company_name});
  const details=dialog.getByRole('tab',{name:'Datos del cliente'});
  const credit=dialog.getByRole('region',{name:'Crédito y cobranza'});
  const contact=dialog.getByRole('region',{name:'Identificación y contacto'});
  const close=dialog.getByRole('button',{name:'Cerrar',exact:true});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(customer.customer_number)).toBeVisible();
  await expect(contact.getByText('cobros@example.test')).toBeVisible();
  await expect(contact.getByText('Sin registrar')).toBeVisible();
  await expect(credit.getByText('Neto 30')).toBeVisible();
  await expect(dialog.getByRole('region',{name:'Subsidiarias y monedas'})).toContainText('Segunda subsidiaria');
  await expect(dialog.locator('record-audit')).toHaveCount(0);
  assert.ok((await dialog.boundingBox()).width>=1000);
  assert.ok((await contact.boundingBox()).x<(await credit.boundingBox()).x);

  await details.focus();
  await details.press('ArrowRight');
  await expect(dialog.getByRole('tab',{name:'Centros de costos'})).toBeFocused();
  await expect(dialog.getByText('Servicios locales')).toBeVisible();
  await expect(dialog.getByText(/Centro de otro|Centro de otra/)).toHaveCount(0);
  await dialog.getByRole('tab',{name:'Comunicaciones'}).click();
  await expect(dialog.locator('iframe')).toHaveAttribute('src',/customer-statement-notifications\.html\?id=17/);
  await dialog.getByRole('tab',{name:'Ficha fiscal CR'}).click();
  await expect(dialog.locator('iframe')).toHaveAttribute('src',/entity=customer&entityId=17&embedded=1/);
  await dialog.getByRole('tab',{name:'Autoría'}).click();
  await expect(dialog.locator('record-audit')).toHaveAttribute('record-id','17');

  await page.setViewportSize({width:390,height:690});
  await details.click();
  assert.ok((await contact.boundingBox()).y<(await credit.boundingBox()).y);
  assert.ok((await dialog.boundingBox()).width<390);
  const scroll=dialog.getByRole('tabpanel',{name:'Datos del cliente'});
  assert.ok(await scroll.evaluate(panel=>panel.scrollHeight>panel.clientHeight && panel.scrollWidth<=panel.clientWidth));
  await dialog.getByText(customer.comments).scrollIntoViewIfNeeded();
  await expect(details).toBeInViewport();
  await expect(close).toBeInViewport();
  await expect(dialog.getByRole('button',{name:'Enviar estado de cuenta'})).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(view).toBeFocused();

  await view.click();
  await dialog.getByRole('button',{name:'Editar cliente'}).click();
  const editor=page.getByRole('dialog',{name:'Editar cliente'});
  await expect(editor.getByLabel('Nombre')).toHaveValue(customer.company_name);
  await editor.getByRole('button',{name:'Cancelar'}).click();
  await page.evaluate(()=>{document.getElementById('app').__vue_app__._container._vnode.component.proxy.rows[0]._actions.canEdit=false;});
  await view.click();
  await expect(dialog.getByRole('button',{name:'Editar cliente'})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Enviar estado de cuenta'}).click();
  await expect(dialog).toHaveCount(0);
  assert.match(await page.evaluate(()=>document.getElementById('app').__vue_app__._container._vnode.component.proxy.workspaceUrl),/id=17&compose=1/);
  assert.deepEqual(writes,[]);
});

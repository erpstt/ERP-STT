import assert from 'node:assert/strict';
import {test} from 'node:test';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';

test('shared authorship renders clear actor and provenance states in views and dialogs',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t,{viewport:{width:900,height:750}});
  const email='integracion-contable-muy-larga-sin-espacios@example.invalid';
  const reference='registro-de-ejecucion-contable-2026-12-08-05784599998';
  const audit={
    created_by_name:'Laura Jiménez',created_by_email:'laura@example.invalid',actor_type:'HUMAN',
    actor_source:'Gentia Web',execution_context_id:reference,
    updated_by_name:'Integración Contable',updated_by_email:email,updated_actor_type:'EXTERNAL_API',
    updated_actor_source:'Integración fiscal'
  };
  let failures=0;
  await page.route('**/api/audit/record-actor?*',async route=>{
    const id=new URL(route.request().url()).searchParams.get('id');
    if(id==='2')return route.fulfill({json:{created_by_email:'legacy-unknown@nexo.invalid'}});
    if(id==='3'&&failures++===0)
      return route.fulfill({status:503,json:{error:{message:'Servicio de autoría no disponible.'}}});
    return route.fulfill({json:id==='4'?{created_by_email:email}:audit});
  });
  await page.goto(baseURL);
  await page.addScriptTag({url:baseURL+'/record-audit.js'});
  await page.evaluate(()=>{
    const main=document.createElement('main');
    document.body.append(main);
    window.NexoRecordAudit.show('invoice','1');
  });
  const panel=page.locator('main record-audit');
  await expect(panel.getByRole('heading',{name:'Autoría del registro'})).toBeVisible();
  await expect(panel.getByText('Laura Jiménez',{exact:true})).toBeVisible();
  await expect(panel.getByText('Integración Contable',{exact:true})).toBeVisible();
  await expect(panel.getByText('API externa',{exact:true})).toBeVisible();
  const origins=panel.getByText('Origen y referencias de la operación',{exact:true});
  await expect(panel.getByText(reference,{exact:true})).toBeHidden();
  await origins.press('Enter');
  await expect(panel.getByText('Origen de creación',{exact:true})).toBeVisible();
  await expect(panel.getByText(reference,{exact:true})).toBeVisible();
  await expect(panel.getByText('Integración fiscal',{exact:true})).toBeVisible();
  await panel.evaluate(host=>host.setAttribute('hide-heading',''));
  await expect(panel.getByRole('heading',{name:'Autoría del registro'})).toHaveCount(0);
  await panel.evaluate(host=>host.removeAttribute('hide-heading'));

  const cards=panel.locator('.actor');
  const desktop=await Promise.all([cards.nth(0).boundingBox(),cards.nth(1).boundingBox()]);
  assert.ok(desktop[1].x>=desktop[0].x+desktop[0].width);
  await page.setViewportSize({width:360,height:690});
  const mobile=await Promise.all([cards.nth(0).boundingBox(),cards.nth(1).boundingBox()]);
  assert.ok(mobile[1].y>=mobile[0].y+mobile[0].height);
  assert.ok(await panel.evaluate(host=>host.scrollWidth<=host.clientWidth));
  await panel.evaluate(host=>host.setAttribute('record-id','2'));
  await expect(panel.getByText('Autor original no disponible.',{exact:true})).toBeVisible();
  await expect(panel.getByText('Registro anterior a la activación de la auditoría.',{exact:true})).toBeVisible();
  await expect(panel.getByText('Sin modificaciones registradas desde la activación de la auditoría.',{exact:true})).toBeVisible();
  await expect(panel.getByText('legacy-unknown@nexo.invalid',{exact:true})).toHaveCount(0);
  await expect(origins).toHaveCount(0);

  await panel.evaluate(host=>host.setAttribute('record-id','3'));
  await expect(panel.getByText('Servicio de autoría no disponible.',{exact:false})).toBeVisible();
  await panel.getByRole('button',{name:'Reintentar'}).click();
  await expect(panel.getByText('Laura Jiménez',{exact:true})).toBeVisible();
  await panel.evaluate(host=>host.setAttribute('record-id','4'));
  await expect(panel.getByText(email,{exact:true})).toHaveCount(1);
  await expect(panel.getByText('Sin modificaciones registradas.',{exact:true})).toBeVisible();

  await page.evaluate(()=>{
    const wrapper=document.createElement('div');
    wrapper.setAttribute('data-record-audit-panel','');
    document.body.append(wrapper);
    window.NexoRecordAudit.show('credit_note','1',wrapper);
    document.body.insertAdjacentHTML('beforeend',window.NexoRecordAudit.button('credit_note','1'));
  });
  const embedded=page.locator('[data-record-audit-panel] record-audit');
  await expect(embedded.getByText('Laura Jiménez',{exact:true})).toBeVisible();
  await expect(embedded.getByRole('heading',{name:'Autoría del registro'})).toHaveCount(0);
  await page.getByRole('button',{name:'Autoría',exact:true}).click();
  const popup=page.getByRole('dialog',{name:'Autoría del registro'});
  await expect(popup.getByRole('heading',{name:'Autoría del registro'})).toHaveCount(1);
  await expect(popup.getByText('Laura Jiménez',{exact:true})).toBeVisible();
  await popup.getByRole('button',{name:'Cerrar'}).press('Escape');
  await expect(popup).toHaveCount(0);
});

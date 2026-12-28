import assert from 'node:assert/strict';
import {test} from 'node:test';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';

test('audit labels change language inside the component and preserve actor identities',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  let requests=0;
  await page.route('**/api/audit/record-actor?*',route=>{
    requests++;
    return route.fulfill({json:{created_by_name:'Creado por',created_by_email:'author@example.invalid',actor_type:'HUMAN',actor_source:'source-original',updated_by_name:null,updated_by_email:null}});
  });
  await page.goto(baseURL);
  await page.evaluate(async()=>{
    const {GentiaI18n}=await import('/i18n.js');
    window.GentiaI18n=new GentiaI18n();
    await window.GentiaI18n.init('en');
  });
  await page.addScriptTag({url:baseURL+'/record-audit.js'});
  await page.evaluate(()=>{const widget=document.createElement('record-audit');widget.setAttribute('table','invoice');widget.setAttribute('record-id','1');document.body.append(widget);});
  const widget=page.locator('record-audit');
  await expect(widget.locator('h4').first()).toHaveText('Created by');
  await expect(widget.locator('.actor strong').first()).toHaveText('Creado por');
  await expect(widget.locator('.secondary').first()).toHaveText('author@example.invalid');
  await page.evaluate(()=>window.GentiaI18n.setLocale('pt'));
  await expect(widget.locator('h4').first()).toHaveText('Criado por');
  await expect(widget.locator('.actor strong').first()).toHaveText('Creado por');
  await expect(widget.locator('.secondary').first()).toHaveText('author@example.invalid');
  assert.equal(requests,1,'Changing language must not reload the audit API');
  await page.evaluate(()=>window.GentiaI18n.setLocale('es'));
  await expect(widget.locator('h4').first()).toHaveText('Creado por');
});

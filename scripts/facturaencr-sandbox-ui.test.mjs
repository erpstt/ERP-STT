import assert from 'node:assert/strict';
import {test} from 'node:test';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';

test('a finalized invoice links to the fiscal draft, validates it and lists the sandbox document',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const calls=[];
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const body=route.request().postDataJSON();
    calls.push([action,body]);
    const responses={
      availability:{enabled:true,id:12},sources:[{id:42,number:'FAC-PRUEBA',date:'2026-12-07'}],
      preview:{number:'FAC-PRUEBA',total:113,currency:'CRC',payload:{currency:'CRC',condicionVenta:'01',medioPago:['04'],detalle:[]},fields:{condicionVenta:{enum:['01','02']},medioPago:{}}},
      validate:{issues:[],token:'synthetic-proof',expiry:Date.now()+10000},
      emit:{consecutivo:'00100001010000000042',state:'queued'},
      list:[{id:'example',source_number:'FAC-PRUEBA',document_type:'01',state:'queued',consecutivo:'00100001010000000042',available:true}]
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?type=01&id=42');
  await expect(page.getByRole('heading',{name:/FAC-PRUEBA/})).toBeVisible();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeDisabled();
  await page.getByRole('button',{name:'Validar comprobante'}).click();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeEnabled();
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Emitir en SANDBOX'}).click();
  await expect(page.getByText('En cola',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'XML firmado'})).toBeVisible();
  assert.equal(calls.find(([action])=>action==='emit')[1].token,'synthetic-proof');
});

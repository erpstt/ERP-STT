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
  await expect(page.getByText('En cola en FacturaenCR',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'XML firmado'})).toBeVisible();
  assert.equal(calls.find(([action])=>action==='emit')[1].token,'synthetic-proof');
});

test('records customer authorizations and shows Hacienda status on the source invoice',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  let saved;
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    if(action==='profile-save')saved=route.request().postDataJSON().data;
    const responses={
      availability:{enabled:true,id:12},
      profiles:[{id:42,name:'Cliente de prueba',identification:'3101000001',data:{}}],
      'profile-save':{ok:true},
      'transaction-status':{eligible:true,documents:[
        {id:'doc',type:'01',state:'sent',consecutivo:'00100001010000000042',available:true,checkedAt:new Date().toISOString()}
      ]},
      status:{state:'accepted',haciendaStatus:'aceptado',haciendaMessage:'Comprobante aceptado'}
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?page=fichas&entity=customer&entityId=42&embedded=1');
  await page.getByRole('button',{name:'Agregar autorización'}).click();
  await page.getByLabel('Tipo de autorización').selectOption('03');
  await page.getByLabel('Número de autorización').fill('LEY-TEST-1');
  await page.getByLabel('Institución emisora').selectOption('01');
  await page.getByLabel('Emisión de la autorización (hora Costa Rica)').fill('2026-11-15T10:00');
  await page.getByLabel('Puntos de IVA exonerados').fill('5');
  await page.getByLabel('Artículo de la norma').fill('8');
  await page.getByLabel('Inciso (0 si no aplica)').fill('0');
  await page.getByLabel('Cubre todos los CABYS').check();
  await page.getByRole('button',{name:'Guardar ficha fiscal'}).click();
  await expect(page.getByText('Ficha fiscal guardada.')).toBeVisible();
  assert.equal(saved.exoneraciones[0].tarifaExonerada,5);
  assert.equal(saved.exoneraciones[0].fechaEmision,'2026-11-15T10:00:00-06:00');
  assert.equal(saved.exoneraciones[0].inciso,0);

  await page.goto(baseURL+'/sales-invoice-view.html?id=42');
  const status=page.getByRole('region',{name:'Estado de Hacienda'});
  await expect(status.getByText('Enviado a Hacienda')).toBeVisible();
  await status.getByRole('button',{name:'Actualizar estado'}).click();
  await expect(status.getByText('Aceptado por Hacienda')).toBeVisible();
  await expect(status.getByText('Comprobante aceptado')).toBeVisible();
});

test('looks up fiscal activities and filters Costa Rica locations by the chosen district',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  let saved;
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const body=route.request().postDataJSON();
    if(action==='taxpayer-lookup')assert.deepEqual(body,{kind:'company',id:'12',identification:'3101000042'});
    if(action==='profile-save')saved=body.data;
    const responses={
      availability:{enabled:true,id:12},
      profiles:[{id:12,name:'Sociedad de prueba',identification:'3101000042',data:{}}],
      'taxpayer-lookup':{name:'SOCIEDAD DE PRUEBA',type:'02',activities:[
        {code:'7830.0',name:'Recursos humanos',primary:true},{code:'8220.0',name:'Centros de llamadas',primary:false}
      ]},
      'profile-save':{ok:true}
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?page=fichas&entity=company&entityId=12&embedded=1');
  await expect(page.getByRole('option',{name:'01 - Cédula física',exact:true})).toBeAttached();
  await page.getByRole('button',{name:'Consultar en Hacienda'}).click();
  await expect(page.getByLabel('Tipo de identificación')).toHaveValue('02');
  await expect(page.getByLabel('Actividad económica')).toHaveValue('7830.0');
  await page.getByLabel('Actividad económica').selectOption({label:'8220.0 - Centros de llamadas'});
  await page.getByLabel('Provincia',{exact:true}).selectOption({label:'1 - San José'});
  await page.getByLabel('Cantón',{exact:true}).selectOption({label:'01 - San José'});
  await page.getByLabel('Distrito',{exact:true}).selectOption({label:'01 - Carmen'});
  await expect(page.locator('#fiscalNeighborhoods option[value="Otoya"]')).toBeAttached();
  await page.getByLabel('Barrio o localidad').fill('Otoya');
  await page.getByRole('button',{name:'Guardar ficha fiscal'}).click();
  await expect(page.getByText('Ficha fiscal guardada.')).toBeVisible();
  assert.equal(saved.tipoIdentificacion,'02');
  assert.equal(saved.codigoActividad,'8220.0');
  assert.deepEqual(saved.ubicacion,{provincia:'1',canton:'01',distrito:'01',barrio:'Otoya'});
  await page.getByLabel('Provincia',{exact:true}).selectOption({label:'2 - Alajuela'});
  await expect(page.getByLabel('Cantón',{exact:true})).toHaveValue('');
  await expect(page.getByLabel('Barrio o localidad')).toHaveValue('');
});

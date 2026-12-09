import assert from 'node:assert/strict';
import {test} from 'node:test';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
import {contentSecurityPolicy} from '../dist/core/security/content-security-policy.js';

test('the Hacienda rejection names the document and separates the reason from notices',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const responses={
      availability:{enabled:true,id:29},
      list:[{source_number:'NC-PRUEBA',document_type:'03',id:'doc-2',state:'rejected',available:true}],
      status:{state:'rejected',haciendaMessage:'SANDBOX&#13;\n[&#13;\n'+
        '-37, ""Provincia del emisor"", 0, 0&#13;\n-17, ""Identificación del receptor"", 0, 0&#13;\n]'}
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?page=documentos&type=03');
  await page.getByRole('button',{name:'Consultar estado'}).click();
  const feedback=page.locator('#notice');
  await expect(feedback).toHaveAttribute('data-error','');
  await expect(feedback).toContainText('Rechazado por Hacienda · NC-PRUEBA');
  const entries=feedback.getByRole('listitem');
  await expect(entries.nth(0)).toContainText('Motivo del rechazo -17');
  await expect(entries.nth(0)).toContainText('XML firmados');
  await expect(entries.nth(1)).toContainText('Aviso -37');
  await expect(entries.nth(1)).toContainText('Sociedad emisora');
  await expect(feedback).not.toContainText('&#13;');
});

test('credit note protects sourced fields and describes the reference reason',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const draft={
    number:'NC-PRUEBA',date:'2026-12-08',total:113,currency:'CRC',
    payload:{condicionVenta:'02',plazoCredito:'30',medioPago:['04'],
      receptor:{tipoIdentificacion:'02',numeroIdentificacion:'3101000001',nombre:'Cliente de prueba'},
      referencia:[{tipoDocumento:'04',numero:'506'+'1'.repeat(47),fechaEmision:'2026-12-08T12:12:20-06:00'}],
      detalle:[{detalle:'Servicio',codigoCabys:'8314300000000',unidadMedida:'Sp',impuesto:[{codigo:'01',codigoTarifa:'08',tarifa:13,monto:13}]}]},
    fields:{condicionVenta:{enum:['01','02','99']},plazoCredito:{},medioPago:{},receptor:{}},
    referenceCodeNames:{'01':'Anula documento de referencia','02':'Corrige monto','06':'Devolución de mercancía','99':'Otro motivo'},
    lockedFields:['condicionVenta','plazoCredito','medioPago.0','receptor.tipoIdentificacion','receptor.numeroIdentificacion',
      'receptor.nombre','referencia.0.tipoDocumento','referencia.0.numero','referencia.0.fechaEmision',
      'detalle.0.codigoCabys','detalle.0.unidadMedida','detalle.0.impuesto.0.codigo','detalle.0.impuesto.0.codigoTarifa',
      'detalle.0.impuesto.0.tarifa','detalle.0.impuesto.0.monto']
  };
  let issued=false;
  let originalUnavailable=false;
  let rejected=false;
  let replaced=false;
  const rejectedId='cb2d5225-6056-407b-9320-e85016b38dc0';
  const oldConsecutive='00100001030000000001',newConsecutive='00100001030000000002';
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const responses={availability:{enabled:true,id:29},sources:[{id:72,number:'NC-PRUEBA',date:draft.date}],preview:draft};
    if(action==='preview'&&issued){
      if(rejected&&route.request().postDataJSON().replaceId===rejectedId)
        return route.fulfill({json:{...draft,replacement:{id:rejectedId,consecutivo:oldConsecutive}}});
      return route.fulfill({json:{...draft,issuedDocument:{id:rejectedId,type:'03',state:rejected?'rejected':'accepted',
        consecutivo:oldConsecutive,canReplace:rejected},
        payload:{...draft.payload,referencia:[{...draft.payload.referencia[0],codigo:'01',razon:'Anulación de la venta'}]}}});
    }
    if(action==='validate'){
      const body=route.request().postDataJSON();
      assert.equal(body.replaceId,rejectedId);
      return route.fulfill({json:{issues:[],token:'synthetic',expiry:Date.now()+60000,payload:body.payload,lockedFields:draft.lockedFields}});
    }
    if(action==='emit'){
      const body=route.request().postDataJSON();
      assert.equal(body.replaceId,rejectedId);
      assert.equal(body.id,'72');
      replaced=true;
      return route.fulfill({json:{consecutivo:newConsecutive,state:'queued'}});
    }
    if(action==='list'){
      assert.equal(replaced,true);
      return route.fulfill({json:[
        {source_number:'NC-PRUEBA',document_type:'03',state:'queued',consecutivo:newConsecutive},
        {source_number:'NC-PRUEBA',document_type:'03',state:'rejected',consecutivo:oldConsecutive,historical:true},
      ]});
    }
    if(action==='preview'&&originalUnavailable){
      return route.fulfill({json:{...draft,referenceIssue:'No se pudo verificar la fecha y hora del comprobante original.',
        payload:{...draft.payload,referencia:[{...draft.payload.referencia[0],fechaEmision:undefined}]}}});
    }
    return route.fulfill({json:responses[action]});
  });

  await page.goto(baseURL+'/electronic-invoicing.html?type=03&id=72');
  await expect(page.getByLabel('Condición de venta',{exact:true})).toHaveValue('02');
  await expect(page.getByLabel('Condición de venta',{exact:true})).toBeDisabled();
  await expect(page.getByLabel('Medio de pago',{exact:true})).toHaveValue('04');
  await expect(page.getByLabel('Medio de pago',{exact:true})).toBeDisabled();
  await expect(page.getByLabel('Plazo de crédito en días')).not.toBeEditable();
  await expect(page.getByLabel('Clave o número del comprobante original')).not.toBeEditable();
  const referenceDate=page.getByLabel('Fecha y hora del original',{exact:true});
  await expect(referenceDate).toHaveValue('2026-12-08T12:12:20-06:00');
  await expect(referenceDate).not.toBeEditable();
  await expect(page.getByLabel('CABYS',{exact:true})).not.toBeEditable();
  await expect(page.getByLabel('Importe del impuesto')).not.toBeEditable();
  const code=page.getByLabel('Código de referencia',{exact:true});
  const reason=page.getByLabel('Razón de referencia',{exact:true});
  await expect(code).toHaveValue('');
  await code.selectOption('02');
  await expect(code.locator('option:checked')).toHaveText('02 · Corrige monto');
  await expect(reason).toHaveValue('Corrige monto');
  await code.selectOption('06');
  await expect(reason).toHaveValue('Devolución de mercancía');
  await reason.fill('Devolución parcial');
  await code.selectOption('02');
  await expect(reason).toHaveValue('Devolución parcial');
  await reason.fill('');
  await code.selectOption('99');
  await page.getByLabel('Descripción del otro motivo',{exact:true}).fill('Ajuste acordado');
  await expect(reason).toHaveValue('Ajuste acordado');
  await page.getByText('Detalle y campos adicionales',{exact:true}).click();
  await expect(page.getByLabel('Datos fiscales enviados al proveedor')).not.toBeEditable();

  originalUnavailable=true;
  await page.reload();
  await expect(page.locator('#issues')).toContainText('No se pudo verificar la fecha y hora del comprobante original.');
  await expect(referenceDate).toHaveValue('');
  await expect(referenceDate).not.toBeEditable();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeDisabled();

  issued=true;
  await page.reload();
  await expect(page.getByText('Aceptado por Hacienda · 00100001030000000001')).toBeVisible();
  await expect(code.locator('option:checked')).toHaveText('01 · Anula documento de referencia');
  await expect(code).toBeDisabled();
  await expect(page.getByRole('button',{name:'Validar comprobante'})).toBeHidden();

  rejected=true;
  await page.reload();
  await page.getByRole('button',{name:'Corregir y volver a emitir'}).click();
  await expect(page.locator('#creditReplacementSummary')).toContainText(oldConsecutive);
  await expect(referenceDate).toHaveValue('2026-12-08T12:12:20-06:00');
  await code.selectOption('01');
  await page.getByRole('button',{name:'Validar comprobante'}).click();
  await page.getByRole('button',{name:'Emitir sustitución en SANDBOX'}).click();
  const confirmation=page.getByRole('dialog',{name:'Confirmar sustitución'});
  await expect(confirmation).toContainText(oldConsecutive);
  await confirmation.locator('#confirmEmit').click();
  await expect(page.getByRole('row').filter({hasText:oldConsecutive})).toContainText('Intento anterior');
  await expect(page.getByRole('row').filter({hasText:newConsecutive})).toBeVisible();
  await expect(page.getByRole('button',{name:'Corregir y volver a emitir'})).toBeHidden();
});

test('each rejected document opens the right replacement or new receiver message',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const ids={'01':'101','02':'102','04':'104','05':'105','06':'106','07':'107','08':'108','09':'109','10':'110'};
  const kinds={'02':'debit','05':'purchase','06':'purchase','07':'purchase','08':'purchase','10':'payment'};
  const messageTypes=new Set(['05','06','07']);
  const rejectedId='cb2d5225-6056-407b-9320-e85016b38dc0';
  const consecutive=type=>'00100001'+type+'0000000001';
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const {type,kind,id,replaceId}=route.request().postDataJSON();
    if(action==='availability')return route.fulfill({json:{enabled:true,id:29}});
    if(action==='sources')return route.fulfill({json:[]});
    if(action==='list')return route.fulfill({json:Object.keys(ids).filter(code=>kind===(kinds[code]??'sale')).map(code=>({
      source_id:ids[code],source_number:'RECHAZADO-'+code,document_type:code,id:rejectedId,state:'rejected',can_replace:true,
      consecutivo:consecutive(code)
    }))});
    if(action==='preview'){
      assert.equal(id,ids[type]);
      assert.equal(replaceId,rejectedId);
      return route.fulfill({json:{number:'RECHAZADO-'+type,date:'2026-12-08',total:113,currency:'CRC',fields:{},
        payload:{},replacement:{id:replaceId,consecutivo:consecutive(type)}}});
    }
    return route.abort();
  });
  for(const type of Object.keys(ids)){
    const isMessage=messageTypes.has(type);
    await page.goto(baseURL+'/electronic-invoicing.html?page=documentos&type='+type);
    await page.getByRole('button',{name:isMessage?'Corregir y generar nuevo mensaje':'Corregir y volver a emitir'}).click();
    await expect(page.locator('#documentType')).toHaveValue(type);
    await expect(page.locator('#creditReplacementSummary')).toContainText(consecutive(type));
    await expect(page.getByRole('button',{name:'Validar comprobante'})).toBeVisible();
    await expect(page.getByRole('button',{name:isMessage?'Enviar nuevo mensaje en SANDBOX':'Emitir sustitución en SANDBOX'})).toBeDisabled();
  }
  await page.goto(baseURL+'/electronic-invoicing.html?type=04&id=104&replace='+rejectedId);
  await expect(page.locator('#creditReplacementSummary')).toContainText(consecutive('04'));
});

test('accepted invoices stay out of the selector and open as read-only by ID',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const accepted={id:780,number:'FAC-ACEPTADA',date:'2026-12-07'};
  const pending={id:781,number:'FAC-PENDIENTE',date:'2026-12-08'};
  const calls=[];
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const body=route.request().postDataJSON();
    calls.push([action,body]);
    const record=String(body?.id)==='780'?accepted:pending;
    const responses={availability:{enabled:true,id:29},sources:[pending],preview:{
      ...record,total:113,currency:'CRC',payload:{condicionVenta:'01',medioPago:['04']},
      fields:{condicionVenta:{enum:['01','02']},medioPago:{}},
      ...(record===accepted?{issuedDocument:{type:'01',state:'accepted',consecutivo:'00100001010000000001'}}:{})
    },validate:{issues:[],expiry:Date.now()+10000,token:'synthetic-proof'}};
    return route.fulfill({json:responses[action]});
  });

  await page.goto(baseURL+'/electronic-invoicing.html?type=01&id=780');
  const selector=page.getByLabel('Transacción finalizada');
  await expect(page.getByText('Aceptado por Hacienda · 00100001010000000001')).toBeVisible();
  await expect(selector.locator('option[value="780"]')).toHaveCount(0);
  await expect(selector.locator('option[value="781"]')).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Validar comprobante'})).toBeHidden();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeHidden();
  await expect(page.getByLabel('Condición de venta',{exact:true})).toBeDisabled();
  assert.deepEqual(calls.find(([action])=>action==='sources')[1],{kind:'sale',type:'01'});

  await selector.selectOption('781');
  await page.getByRole('button',{name:'Cargar transacción'}).click();
  await expect(page.getByRole('heading',{name:'FAC-PENDIENTE'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeDisabled();
  await page.getByRole('button',{name:'Validar comprobante'}).click();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeEnabled();
  assert.equal(calls.filter(([action])=>action==='validate').length,1);
});

test('a finalized invoice links to the fiscal draft, validates it and lists the sandbox document',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const calls=[];
  let finishEmission;
  let sent=false;
  const pendingEmission=new Promise(resolve=>{finishEmission=resolve;});
  t.after(finishEmission);
  await page.route('**/api/electronic-invoicing/**',async route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const body=route.request().postDataJSON();
    calls.push([action,body]);
    if(action==='emit'){await pendingEmission;sent=true;}
    const responses={
      availability:{enabled:true,id:12},sources:sent?[]:[{id:42,number:'FAC-PRUEBA',date:'2026-12-07'}],
      preview:{
        number:'FAC-PRUEBA',date:'2026-12-07',total:113,currency:'CRC',saleTerms:{name:'Neto 30',days:30},
        fiscalExchange:{date:'2026-12-07',rate:1,source:'Moneda del comprobante (CRC)'},
        payload:{currency:'CRC',exchangeRate:1,condicionVenta:'02',plazoCredito:'30',medioPago:['04'],codigoActividadReceptor:'6201.0',
          receptor:{nombre:'Cliente de prueba',tipoIdentificacion:'02',numeroIdentificacion:'3101000001',codigoActividad:'6920.0',
            correoElectronico:'cliente@example.test',ubicacion:{provincia:'1',canton:'01',distrito:'01',otrasSenas:'Dirección registrada'}},
          detalle:[{detalle:'Servicio de prueba',codigoCabys:'8314300000000',unidadMedida:'Sp',impuesto:[{codigo:'01',codigoTarifa:'08',tarifa:13,monto:13}]}]},
        fields:{condicionVenta:{enum:['01','02','99']},plazoCredito:{},condicionVentaOtros:{},exchangeRate:{type:'number'},medioPago:{},receptor:{}}
      },
      validate:{issues:[],token:'synthetic-proof',expiry:Date.now()+10000},
      emit:{consecutivo:'00100001010000000042',state:'queued'},
      list:[{id:'example',source_number:'FAC-PRUEBA',document_type:'01',state:'queued',consecutivo:'00100001010000000042',available:true}]
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?type=01&id=42');
  await expect(page.getByRole('heading',{name:/FAC-PRUEBA/})).toBeVisible();
  await expect(page.getByText(/Neto 30/)).toBeVisible();
  const exchangeRate=page.getByLabel('Tipo de cambio a CRC',{exact:true});
  await expect(exchangeRate).toHaveValue('1');
  await expect(exchangeRate).not.toBeEditable();
  await expect(page.getByText('Moneda del comprobante (CRC) · 2026-12-07')).toBeVisible();
  const condition=page.getByLabel('Condición de venta',{exact:true});
  await expect(condition.locator('option:checked')).toHaveText('02 · Crédito');
  await expect(page.getByLabel('Nombre fiscal',{exact:true})).toHaveValue('Cliente de prueba');
  await expect(page.getByLabel('Actividad económica',{exact:true})).toHaveCount(1);
  await expect(page.getByLabel('Actividad económica',{exact:true})).toHaveValue('6201.0');
  await page.getByLabel('Actividad económica',{exact:true}).fill('6920.0');
  await page.getByText('Dirección y teléfono fiscales',{exact:true}).click();
  await expect(page.getByLabel('Otras señas',{exact:true})).toHaveValue('Dirección registrada');
  await condition.selectOption('01');
  await expect(page.getByLabel('Plazo de crédito en días')).toBeHidden();
  await condition.selectOption('02');
  await expect(page.getByLabel('Plazo de crédito en días')).toHaveValue('30');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeDisabled();
  await page.getByRole('button',{name:'Validar comprobante'}).click();
  await expect(page.getByRole('button',{name:'Emitir en SANDBOX'})).toBeEnabled();
  const command=calls.find(([action])=>action==='validate')[1];
  assert.equal(command.payload.codigoActividadReceptor,undefined);
  assert.equal(command.payload.receptor.codigoActividad,'6920.0');
  const emitButton=page.getByRole('button',{name:'Emitir en SANDBOX'});
  const dialog=page.getByRole('dialog',{name:'Confirmar emisión'});
  await emitButton.click();
  await expect(dialog.getByText('FAC-PRUEBA',{exact:true})).toBeVisible();
  await expect(dialog.getByText('CRC 113,00',{exact:true})).toBeVisible();
  await expect(dialog.getByText('Cliente de prueba',{exact:true})).toBeVisible();
  await expect(dialog.getByText('07/12/2026',{exact:true})).toBeVisible();
  const cancel=dialog.getByRole('button',{name:'Cancelar'});
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(dialog).toBeHidden();
  await expect(emitButton).toBeFocused();
  assert.equal(calls.filter(([action])=>action==='emit').length,0);

  await emitButton.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await emitButton.click();
  const confirm=dialog.getByRole('button',{name:'Confirmar envío'});
  await confirm.click();
  await expect(dialog.getByRole('status')).toHaveText('Enviando a FacturaenCR…');
  await expect(confirm).toBeDisabled();
  await expect(cancel).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  finishEmission();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('En cola en FacturaenCR',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'XML firmado'})).toBeVisible();
  assert.equal(calls.filter(([action])=>action==='emit').length,1);
  assert.equal(calls.find(([action])=>action==='emit')[1].token,'synthetic-proof');
  await page.getByRole('button',{name:'Validar y emitir',exact:true}).click();
  await expect(page.getByLabel('Transacción finalizada').locator('option')).toHaveText('No hay transacciones pendientes de emisión');
  await expect(page.getByLabel('ID interno de Gentia')).toHaveValue('');
});

test('records customer authorizations and shows Hacienda status on the source invoice',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const requestedFiles=[];
  const signedXml='<?xml version="1.0"?><FacturaElectronica><Clave>123</Clave></FacturaElectronica>';
  const answerXml='<?xml version="1.0"?><MensajeHacienda><DetalleMensaje>Aceptado</DetalleMensaje></MensajeHacienda>';
  await page.route('**/sales-invoice-view.html?*',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,headers:{...response.headers(),'content-security-policy':contentSecurityPolicy('/sales-invoice-view.html?id=42')}});
  });
  await page.route('**/api/sales/invoice-context?**',route=>route.fulfill({json:{
    invoices:[{invoice_id:42,invoice_number:'FAC-PRUEBA',customer_id:42,currency_id:1,invoice_date:'2026-12-07',total_amount:113}],
    invoiceLines:[],withholdings:[],customers:[{customer_id:42,company_name:'Cliente de prueba'}],products:[],taxes:[],terms:[],
    currencies:[{currency_id:1,currency_code:'CRC'}],countries:[{country_id:1,country_code_iso2:'CR'}],supports:[],subsidiaries:[{name:'Empresa de prueba',country_id:1}]
  }}));
  let saved;
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    if(action==='profile-save')saved=route.request().postDataJSON().data;
    if(['pdf','xml','xml-respuesta'].includes(action)){
      assert.deepEqual(route.request().postDataJSON(),{kind:'sale',id:'doc'});
      assert.equal(route.request().headers().authorization,'Bearer synthetic');
      requestedFiles.push(action);
      return route.fulfill({contentType:action==='pdf'?'application/pdf':'application/xml',body:action==='pdf'?'%PDF-1.4\n%%EOF':action==='xml'?signedXml:answerXml});
    }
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
  const status=page.getByRole('region',{name:'Comprobantes electrónicos'});
  await expect(status.getByText('Enviado a Hacienda')).toBeVisible();
  await expect(status.getByText('Pendiente de respuesta')).toBeVisible();
  await status.getByRole('button',{name:'Actualizar estado'}).click();
  await expect(status.getByText('Aceptado por Hacienda')).toBeVisible();
  await expect(status.getByText('Comprobante aceptado')).toBeVisible();
  const preview=page.locator('#invoiceFiscalPreview');
  await status.getByRole('button',{name:'Ver XML firmado'}).click();
  await expect(preview.locator('pre')).toHaveText(signedXml);
  const signedDownload=page.waitForEvent('download');
  await preview.getByRole('button',{name:'Descargar archivo'}).click();
  assert.equal((await signedDownload).suggestedFilename(),'FAC-PRUEBA-00100001010000000042-firmado.xml');
  await preview.getByRole('button',{name:'Cerrar'}).click();
  await status.getByRole('button',{name:'Ver Respuesta de Hacienda'}).click();
  await expect(preview.locator('pre')).toHaveText(answerXml);
  await page.keyboard.press('Escape');
  await status.getByRole('button',{name:'Ver PDF electrónico'}).click();
  if(await page.evaluate(()=>navigator.pdfViewerEnabled===false)){
    await expect(preview.getByText('Descargue el PDF para abrirlo en su visor.')).toBeVisible();
    await expect(preview.getByRole('button',{name:'Descargar archivo'})).toBeVisible();
  }else await expect(preview.locator('iframe')).toHaveAttribute('src',/^blob:/);
  await preview.getByRole('button',{name:'Cerrar'}).click();
  assert.deepEqual(requestedFiles,['xml','xml-respuesta','pdf']);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('sales notes use the invoice layout and the fiscal files for the selected note kind',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  const note={invoice_id:42,customer_id:5,currency_id:1,note_date:'2026-12-08',amount:113,memo:'Ajuste de prueba'};
  const calls=[];
  await page.route('**/api/sales/note-context/**',route=>route.fulfill({json:{
    credits:[{...note,cn_id:7,cn_number:'NC-PRUEBA'}],debits:[{...note,dn_id:7,dn_number:'ND-PRUEBA'}],noteLines:[],
    invoices:[{invoice_id:42,invoice_number:'FAC-PRUEBA'}],customers:[{customer_id:5,company_name:'Cliente de prueba'}],
    products:[],currencies:[{currency_id:1,currency_code:'CRC',name:'Colón'}],countries:[{country_id:1,country_code_iso2:'CR'}],
    subsidiaries:[{name:'Empresa de prueba',country_id:1}],access:{canEdit:false}
  }}));
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    const body=route.request().postDataJSON();
    calls.push([action,body]);
    if(action==='transaction-status')return route.fulfill({json:{eligible:true,documents:[{
      id:body.kind+'-document',type:body.kind==='credit'?'03':'02',state:'accepted',available:true
    }]}});
    return route.fulfill({contentType:'application/xml',body:`<Comprobante>${body.id}</Comprobante>`});
  });
  for(const [routeKind,kind,type,title] of [['CREDIT','credit','03','Nota de crédito'],['DEBIT','debit','02','Nota de débito']]){
    await page.goto(baseURL+'/sales-note-view.html?kind='+routeKind+'&id=7');
    await expect(page.getByRole('heading',{level:1,name:title})).toBeVisible();
    await expect(page.locator('#related')).toHaveText('FAC-PRUEBA');
    await expect(page.locator('#edit')).toBeHidden();
    const documents=page.getByRole('region',{name:'Comprobantes electrónicos'});
    await expect(documents.getByText('Aceptado por Hacienda')).toBeVisible();
    await expect(documents.getByRole('link',{name:'Ir a facturación electrónica'})).toHaveAttribute('href',`/electronic-invoicing.html?type=${type}&id=7`);
    await documents.getByRole('button',{name:'Ver Respuesta de Hacienda'}).click();
    await expect(page.locator('#invoiceFiscalPreview pre')).toHaveText(`<Comprobante>${kind}-document</Comprobante>`);
    await page.getByRole('button',{name:'Cerrar',exact:true}).click();
    assert.deepEqual(calls.slice(-2),[['transaction-status',{kind,id:'7'}],['xml-respuesta',{kind,id:kind+'-document'}]]);
  }
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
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

test('product fiscal profile searches CABYS by name and code and saves the selected Hacienda unit',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  let saved;
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    if(action==='profile-save')saved=route.request().postDataJSON();
    const responses={
      availability:{enabled:true,id:12},
      profiles:[{id:42,name:'Producto de prueba',data:{unidadMedida:'Sp'}}],
      'profile-save':{ok:true}
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?page=fichas&entity=product&entityId=42&embedded=1');
  const cabys=page.getByRole('combobox',{name:'Código CABYS'});
  const unit=page.getByLabel('Unidad de medida de Hacienda');
  await expect(unit).toHaveValue('Sp');
  await cabys.fill('jugo tomate concentrado');
  const options=page.getByRole('listbox',{name:'Coincidencias de CABYS'});
  await options.getByRole('option',{name:/2132100000100.*Jugo de tomate concentrado/i}).click();
  await expect(cabys).toHaveValue('2132100000100');
  await cabys.fill('0111100000100');
  await expect(options.getByRole('option',{name:/Trigo duro/})).toBeVisible();
  await cabys.press('ArrowDown');
  await cabys.press('Enter');
  await expect(options).toBeHidden();
  await expect(cabys).toHaveValue('0111100000100');
  await unit.selectOption({label:'Kg - Kilogramo'});
  await page.getByRole('button',{name:'Guardar ficha fiscal'}).click();
  await expect(page.getByText('Ficha fiscal guardada.')).toBeVisible();
  assert.deepEqual(saved,{kind:'product',id:'42',data:{codigoCabys:'0111100000100',unidadMedida:'Kg'}});
});

test('the tax profile selects the Hacienda tax and rate codes from its fiscal equivalence',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  let saved;
  await page.route('**/api/electronic-invoicing/**',route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    if(action==='profile-save')saved=route.request().postDataJSON();
    const responses={
      availability:{enabled:true,id:29},
      profiles:[
        {id:2,name:'CR_IVA_13%',data:{codigo:'01',codigoTarifa:'08'}},
        {id:3,name:'CR_IVA_EXENTO',data:{codigo:'01',codigoTarifa:'10'}},
        {id:51,name:'RET-REM-CR-8.5-TRANSP',data:{}}
      ],
      'profile-save':{ok:true}
    };
    return route.fulfill({json:responses[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?page=fichas&entity=tax&entityId=2');
  const tax=page.getByLabel('Código de impuesto de Hacienda');
  const rate=page.getByLabel('Código de tarifa IVA');
  await expect(tax).toHaveValue('01');
  await expect(rate).toHaveValue('08');
  await expect(rate.locator('option:checked')).toHaveText('08 - 13 %');
  await page.getByLabel('Registro').selectOption('51');
  await expect(tax).toHaveValue('');
  await expect(rate).toHaveValue('');
  await page.getByLabel('Registro').selectOption('3');
  await expect(rate).toHaveValue('10');
  await page.getByRole('button',{name:'Guardar ficha fiscal'}).click();
  await expect(page.getByText('Ficha fiscal guardada.')).toBeVisible();
  assert.deepEqual(saved,{kind:'tax',id:'3',data:{codigo:'01',codigoTarifa:'10'}});
});

test('connection view presents the active society and accessible verification states on desktop and mobile',async t=>{
  const {page,baseURL}=await bankBrowserFixture(t);
  await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic'));
  let finishVerification, checks=0;
  const paused=new Promise(resolve=>{finishVerification=resolve;});
  t.after(()=>finishVerification());
  await page.route('**/api/electronic-invoicing/**',async route=>{
    const action=new URL(route.request().url()).pathname.split('/').at(-1);
    if(action==='connection'){
      checks++;
      await paused;
      const result=checks===1
        ? {active:true,environment:'sandbox',state:'ACTIVA EN SANDBOX'}
        : {active:false,environment:'sandbox',state:'FALTA X-API-SECRET'};
      return route.fulfill({json:result});
    }
    const context={
      availability:{enabled:true,id:29},
      company:{id:29,name:'GBS DATA CORPORATION S.A.'}
    };
    return route.fulfill({json:context[action]});
  });
  await page.goto(baseURL+'/electronic-invoicing.html?page=conexion');
  const panel=page.getByRole('region',{name:'Conexión con FacturaenCR'});
  const feedback=panel.getByRole('status');
  const verify=panel.getByRole('button',{name:'Verificar conexión',exact:true});
  await expect(panel.getByRole('heading',{name:'GBS DATA CORPORATION S.A.'})).toBeVisible();
  await expect(feedback.getByText('Pendiente de verificación')).toBeVisible();
  await verify.click();
  try{
    await expect(panel.getByRole('button',{name:'Verificando…'})).toBeDisabled();
    await expect(feedback.getByText('Verificando conexión')).toBeVisible();
  }finally{finishVerification();}
  await expect(feedback).toHaveAttribute('data-tone','success');
  await expect(feedback.getByText('Conexión activa')).toBeVisible();
  await expect(panel.locator('time')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  const card=await panel.locator('.connection-card').boundingBox();
  const details=await panel.locator('.connection-checks').boundingBox();
  assert.ok(details.y>=card.y+card.height,'Verification details stack below the action on mobile');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await verify.click();
  await expect(feedback).toHaveAttribute('data-tone','warning');
  await expect(feedback.getByText('Falta el secreto de API')).toBeVisible();
  await expect(feedback.getByText('Guarda el X-API-Secret en Supabase Vault.')).toBeVisible();
});

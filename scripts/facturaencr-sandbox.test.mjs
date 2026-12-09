import assert from 'node:assert/strict';
import {test} from 'node:test';
import {electronicInvoicing} from '../dist/modules/electronic-invoicing/facturaencr.service.js';
import {haciendaDiagnostics} from '../public/electronic-invoicing-status.js';

test('Hacienda diagnostics decode the historic response and prioritize the rejection',()=>{
  const haciendaMessage='Ambiente de pruebas.&#13;\n[&#13;\ncodigo, mensaje, fila, columna&#13;\n'+
    '-37, ""La provincia, cantón y distrito no concuerdan"", 0, 0&#13;\n'+
    '-17, ""La identificación del receptor no coincide"", 0, 0&#13;\n]';
  const stored=haciendaDiagnostics({state:'rejected',haciendaMessage});
  assert.equal(stored.rejected,true);
  assert.deepEqual(stored.diagnostics.map(({code,warning})=>[code,warning]),[['-17',false],['-37',true]]);
  assert.ok(stored.diagnostics[0].action.includes('XML firmados'));
  const structured=haciendaDiagnostics({state:'rejected',haciendaMessage,rechazo:{codigos:[
    {codigo:'-501',explicacion:'Verifica &quot;el total&quot; &#13; en el comprobante.',
      comoArreglarlo:'Revisa los importes.',bloqueaPorSiSolo:false}
  ]}});
  assert.equal(structured.diagnostics[1].message,'Verifica "el total" \n en el comprobante.');
  assert.equal(structured.diagnostics[1].warning,true);
});

test('the status endpoint retains the Hacienda response and returns structured rejection codes',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',
    SUPABASE_SERVICE_ROLE_KEY:'test-service',FACTURAENCR_SANDBOX_24_API_KEY:'test-key',FACTURAENCR_SANDBOX_24_API_SECRET:'test-secret'};
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  const previousFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=previousFetch;for(const key of Object.keys(env))delete process.env[key];});
  const raw='Respuesta de Hacienda &#13; -17';
  globalThis.fetch=async(input,init)=>{
    const path=new URL(input).pathname;
    if(path.endsWith('/gentia_fe_cr_context'))return Response.json({sid:24,providerId:'document-1'});
    if(path.endsWith('/documents/document-1'))return Response.json({
      status:'rejected',haciendaStatus:'rechazado',haciendaMessage:raw,rechazo:{codigos:[
        {codigo:'-37',explicacion:'Ubicación del emisor',bloqueaPorSiSolo:false}
      ]}
    });
    if(path.endsWith('/gentia_fe_cr_record_hacienda')){
      assert.equal(JSON.parse(init.body).p_message,raw);
      return Response.json({state:'rejected',haciendaStatus:'rechazado',haciendaMessage:raw});
    }
    throw Error('Unexpected request: '+path);
  };
  const result=await electronicInvoicing('Bearer test-user','status',{kind:'credit',id:'doc'});
  assert.equal(result.haciendaMessage,raw);
  assert.deepEqual(result.rechazo.codigos,[{codigo:'-37',explicacion:'Ubicación del emisor',bloqueaPorSiSolo:false}]);
});

test('credit notes restore original fiscal data, including at validation and emission',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service',
    FACTURAENCR_SANDBOX_24_API_KEY:'test-key',FACTURAENCR_SANDBOX_24_API_SECRET:'test-secret'};
  const previousFetch=globalThis.fetch;
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  t.after(()=>{globalThis.fetch=previousFetch;for(const key of Object.keys(env))delete process.env[key];});

  const originalKey='506'+'1'.repeat(47);
  const originalIssueDate='2026-12-08T12:12:20-06:00';
  const sale={condicionVenta:'02',plazoCredito:'30',medioPago:[{tipo:'04',monto:200},{tipo:'02',monto:26}],
    total:226};
  const source={id:72,revision:'101',actor:4,kind:'credit',number:'NC-TEST',subsidiary_id:24,date:'2026-12-08',
    total:113,currency:'CRC',functionalCurrency:'CRC',company:{emisorLegalId:'3101000000',codigoActividad:'6201.0'},
    party:{nombre:'Cliente original',tipoIdentificacion:'02',numeroIdentificacion:'3101000001'},
    lines:[{cantidad:1,precioUnitario:100,detalle:'Servicio',tarifa:13,impuestoERP:13,producto:{codigoCabys:'8314300000000',unidadMedida:'Sp'},impuesto:{codigo:'01',codigoTarifa:'08'}}],
    related:[{type:'04',date:'2026-12-08',key:originalKey,originalSale:sale}],
    draft:{referencia:[{tipoDocumento:'04',numero:originalKey,fechaEmision:'2026-12-08T00:00:00-06:00'}]}};
  const json=(value,status=200)=>new Response(JSON.stringify(value),{status});
  const emissions=[];
  const replacements=[];
  const replacementTracking=[];
  const rejectedId='cb2d5225-6056-407b-9320-e85016b38dc0';
  const replacedClave='506'+'3'.repeat(47);
  const fiscalConsecutive='00100001030000000003';
  let replacementStatus=202;
  let originalBalance=226;
  let signedXmlStatus=200;
  let signedXmlKey=originalKey;
  globalThis.fetch=async(input,init)=>{
    const url=new URL(input);
    if(url.pathname.endsWith('/gentia_fe_cr_context'))return json(source);
    if(url.pathname.endsWith('/gentia_fe_cr_transaction_documents'))return json({detalle:[]});
    if(url.pathname.endsWith('/gentia_fe_cr_track'))return json({id:'attempt-credit'});
    if(url.pathname.endsWith('/gentia_fe_cr_replace_document')){
      const body=JSON.parse(init.body);
      replacementTracking.push(body);
      return json({id:'attempt-replacement'});
    }
    if(url.pathname.endsWith('/documents/clave/'+originalKey)){
      assert.equal(init.method,'GET');
      return json({clave:originalKey,documentId:'original-document-id',status:'accepted',environment:'sandbox',
        issueDate:'2026-12-08T18:12:20.689Z',createdAt:'2026-12-09T02:00:00.000Z',currency:'CRC',credito:{saldo:originalBalance}});
    }
    if(url.pathname.endsWith('/documents/original-document-id/xml')){
      assert.equal(init.method,'GET');
      return new Response(`<TiqueteElectronico xmlns="urn:test:tiquete">
        <Clave>${signedXmlKey}</Clave>
        <!-- <FechaEmision>2026-12-08T00:00:00-06:00</FechaEmision> -->
        <FechaEmision>${originalIssueDate}</FechaEmision>
        <InformacionReferencia><FechaEmision>2026-12-07T09:00:00-06:00</FechaEmision></InformacionReferencia>
      </TiqueteElectronico>`,{status:signedXmlStatus,headers:{'Content-Type':'application/xml; charset=utf-8'}});
    }
    if(url.pathname.endsWith('/auth/verify'))return json({ok:true,apiKey:{environment:'sandbox',scopes:['documents:read','documents:write']}});
    if(url.pathname.endsWith('/certificates'))return json({items:[{environment:'sandbox',status:'active',estadoFirma:'usable',notAfter:'2038-01-01',emisor:{numeroIdentificacion:'3101000000'}}]});
    if(url.pathname.endsWith('/catalogs/cabys'))return json({items:[{codigo:'8314300000000'}]});
    if(url.pathname.endsWith('/documents/nota-credito')){
      emissions.push(JSON.parse(init.body));
      return json({documentId:'credit-id',environment:'sandbox',status:'queued'},202);
    }
    if(url.pathname.endsWith('/documents/rejected-provider-document/reemitir')){
      assert.equal(init.method,'POST');
      assert.equal(new Headers(init.headers).get('Idempotency-Key'),'attempt-replacement');
      replacements.push(JSON.parse(init.body));
      return json(replacementStatus===202?{documentId:'replacement-document',clave:'506'+'4'.repeat(47),
        consecutivo:fiscalConsecutive,environment:'sandbox',status:'queued'}:{code:'validation_failed'},replacementStatus);
    }
    throw Error('Unexpected request: '+url.pathname);
  };
  const run=(action,values={})=>electronicInvoicing('Bearer test-user',action,{kind:'credit',type:'03',id:72,...values});
  const preview=await run('preview');
  assert.equal(preview.payload.condicionVenta,'02');
  assert.equal(preview.payload.plazoCredito,'30');
  assert.deepEqual(preview.payload.medioPago,[{tipo:'04'},{tipo:'02'}]);
  assert.equal(preview.payload.referencia[0].fechaEmision,originalIssueDate);
  assert.ok(preview.lockedFields.includes('referencia.0.fechaEmision'));
  assert.equal(preview.payload.referencia[0].codigo,undefined);
  assert.equal(preview.referenceCodeNames['02'],'Corrige monto');
  assert.ok(preview.lockedFields.includes('medioPago.0.tipo'));
  assert.ok(!preview.lockedFields.includes('medioPago.0.monto'));
  assert.ok(preview.lockedFields.includes('detalle.0.impuesto.0.monto'));

  const edited={...preview.payload,condicionVenta:'01',plazoCredito:'7',receptor:{nombre:'Nombre cambiado'},
    medioPago:[{tipo:'01',monto:90},{tipo:'03',monto:23}],
    detalle:[{...preview.payload.detalle[0],precioUnitario:1}],
    referencia:[{numero:'9'.repeat(50),fechaEmision:'2026-12-08T00:00:00-06:00',codigo:'02',razon:'  '}]};
  const manual=await run('preview',{payload:{...edited,referencia:[{...edited.referencia[0],razon:'Devolución de un servicio'}]}});
  assert.equal(manual.payload.referencia[0].razon,'Devolución de un servicio');
  const other=await run('preview',{payload:{...edited,referencia:[{...edited.referencia[0],codigo:'99',codigoReferenciaOTRO:'Ajuste acordado'}]}});
  assert.equal(other.payload.referencia[0].razon,'Ajuste acordado');
  const validated=await run('validate',{payload:edited});
  assert.deepEqual(validated.issues,[]);
  assert.equal(validated.payload.receptor.nombre,'Cliente original');
  assert.equal(validated.payload.detalle[0].precioUnitario,100);
  assert.equal(validated.payload.referencia[0].numero,originalKey);
  assert.equal(validated.payload.referencia[0].fechaEmision,originalIssueDate);
  assert.equal(validated.payload.referencia[0].codigo,'02');
  assert.equal(validated.payload.referencia[0].razon,'Corrige monto');
  await run('emit',{payload:edited,token:validated.token,expiry:validated.expiry});
  assert.deepEqual(emissions[0].medioPago,[{tipo:'04',monto:90},{tipo:'02',monto:23}]);
  assert.equal(emissions[0].condicionVenta,'02');
  assert.equal(emissions[0].referencia[0].fechaEmision,originalIssueDate);
  assert.equal(emissions[0].referencia[0].razon,'Corrige monto');

  signedXmlStatus=503;
  const unavailable=await run('preview');
  assert.match(unavailable.referenceIssue,/fecha y hora del comprobante original/);
  assert.equal(unavailable.payload.referencia[0].fechaEmision,undefined);
  assert.ok(unavailable.lockedFields.includes('referencia.0.fechaEmision'));
  const blocked=await run('validate',{payload:edited});
  assert.equal(blocked.payload.referencia[0].fechaEmision,undefined);
  assert.equal(blocked.token,undefined);
  assert.deepEqual(blocked.issues,[unavailable.referenceIssue]);
  await assert.rejects(()=>run('emit',{payload:edited,token:validated.token,expiry:validated.expiry}),{status:409});
  assert.equal(emissions.length,1);

  signedXmlStatus=200;
  signedXmlKey='9'.repeat(50);
  assert.equal((await run('validate',{payload:edited})).token,undefined);
  signedXmlKey=originalKey;
  delete sale.medioPago;
  assert.equal((await run('preview')).payload.medioPago,undefined);
  source.issuedCredit={state:'accepted',consecutivo:'00100001030000000001',payload:emissions[0]};
  assert.equal((await run('preview')).issuedDocument.state,'accepted');
  assert.deepEqual((await run('preview')).payload,emissions[0]);
  await assert.rejects(()=>run('validate',{payload:edited}),{status:409});
  await assert.rejects(()=>run('draft-save',{payload:edited}),{status:409});

  source.issuedCredit={state:'rejected',id:rejectedId,clave:replacedClave,
    providerId:'rejected-provider-document',consecutivo:'00100001030000000002',
    payload:{...emissions[0],referencia:[{...emissions[0].referencia[0],fechaEmision:'2026-12-08T00:00:00-06:00'}]}};
  const rejected=await run('preview');
  assert.equal(rejected.issuedDocument.canReplace,true);
  assert.equal(rejected.issuedDocument.providerId,undefined);
  await assert.rejects(()=>run('preview',{replaceId:'44444444-4444-4444-8444-444444444444'}),{status:409});
  const replacement=await run('preview',{replaceId:rejectedId});
  assert.equal(replacement.replacement.id,rejectedId);
  assert.equal(replacement.payload.referencia[0].fechaEmision,originalIssueDate);
  assert.equal(replacement.payload.referencia[0].razon,'Corrige monto');
  const toReplace={replaceId:rejectedId,payload:replacement.payload};
  originalBalance=100;
  const excess=await run('validate',toReplace);
  assert.match(excess.issues.join(' '),/supera el saldo fiscal/);
  assert.equal(excess.token,undefined);
  originalBalance=226;
  const review=await run('validate',toReplace);
  assert.deepEqual(review.issues,[]);
  const request={...toReplace,expiry:review.expiry,token:review.token};
  await assert.rejects(()=>run('emit',{...request,token:validated.token}),{status:409});
  replacementStatus=422;
  await assert.rejects(()=>run('emit',request),{status:422});
  assert.equal(replacementTracking.at(-1).p_action,'discard');
  replacementStatus=202;
  const substituted=await run('emit',request);
  assert.equal(substituted.consecutivo,fiscalConsecutive);
  assert.equal(replacementTracking[0].p.replaceId,rejectedId);
  assert.equal(replacementTracking[0].p.sourceId,source.id);
  assert.equal(replacements.at(-1).referencia[0].numero,originalKey);
  assert.equal(replacements.at(-1).referencia[0].fechaEmision,originalIssueDate);
  assert.equal(emissions.length,1);
});

test('each supported fiscal document is replaced on its own accounting transaction',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service',
    FACTURAENCR_SANDBOX_24_API_KEY:'test-key',FACTURAENCR_SANDBOX_24_API_SECRET:'test-secret'};
  const previousFetch=globalThis.fetch;
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  t.after(()=>{globalThis.fetch=previousFetch;for(const key of Object.keys(env))delete process.env[key];});

  const replaceId='cb2d5225-6056-407b-9320-e85016b38dc0', originalKey='506'+'1'.repeat(47);
  const originalIssueDate='2026-12-08T12:12:20-06:00';
  const tracking=[],reissued=[];
  let source;
  globalThis.fetch=async(input,init)=>{
    const path=new URL(input).pathname;
    if(path.endsWith('/gentia_fe_cr_context'))return Response.json(source);
    if(path.endsWith('/gentia_fe_cr_transaction_documents'))return Response.json({detalle:[]});
    if(path.endsWith('/gentia_fe_cr_replace_document')||path.endsWith('/gentia_fe_cr_track')){
      tracking.push(JSON.parse(init.body));
      return Response.json({id:'fiscal-attempt'});
    }
    if(path.endsWith('/documents/clave/'+originalKey))return Response.json({clave:originalKey,documentId:'accepted-original',status:'accepted',environment:'sandbox'});
    if(path.endsWith('/documents/accepted-original/xml'))return new Response(
      `<FacturaElectronica><Clave>${originalKey}</Clave><FechaEmision>${originalIssueDate}</FechaEmision></FacturaElectronica>`,
      {headers:{'Content-Type':'application/xml'}});
    if(path.endsWith('/auth/verify'))return Response.json({ok:true,apiKey:{environment:'sandbox',scopes:['documents:read','documents:write']}});
    if(path.endsWith('/certificates'))return Response.json({items:[{environment:'sandbox',status:'active',estadoFirma:'usable',notAfter:'2038-01-01',emisor:{numeroIdentificacion:'3101000000'}}]});
    if(path.endsWith('/catalogs/cabys'))return Response.json({items:[{codigo:'8314300000000'}]});
    const type=source.issuedDocument.type;
    if(path.endsWith('/documents/rejected-'+type+'/reemitir')){
      assert.equal(init.method,'POST');
      assert.equal(new Headers(init.headers).get('Idempotency-Key'),'fiscal-attempt');
      reissued.push(JSON.parse(init.body));
      return Response.json({documentId:'substitute-'+type,clave:'506'+'4'.repeat(47),
        consecutivo:'00100001'+type+'0000000002',environment:'sandbox',status:'queued'},{status:202});
    }
    throw Error('Unexpected request: '+path);
  };
  for(const [kind,type,id] of [['sale','01',101],['debit','02',102],['sale','04',104],['purchase','08',108],['sale','09',109],['payment','10',110]]){
    const isExport=type==='09',isRep=type==='10',netTax=isExport?0:13;
    const line={cantidad:1,precioUnitario:100,detalle:'Servicio',codigoCabys:'8314300000000',unidadMedida:'Sp',
      impuesto:[{codigo:'01',codigoTarifa:isExport?'10':'08',tarifa:netTax,monto:netTax}]};
    const payload={currency:'CRC',codigoActividad:'6201.0',condicionVenta:'01',medioPago:[{tipo:'04'}],
      receptor:{tipoIdentificacion:'02',numeroIdentificacion:'3101000001',nombre:'Cliente de prueba'},detalle:[line],
      ...(type==='02'?{referencia:[{tipoDocumento:'01',numero:originalKey,fechaEmision:'2026-12-08T00:00:00-06:00',codigo:'02',razon:'Corrige monto'}]}:{})};
    if(type==='08'){
      payload.receptor={tipoIdentificacion:'05',numeroIdentificacion:'US-TAX-9',nombre:'Proveedor extranjero',otrasSenasExtranjero:'Dirección de prueba'};
      payload.referencia=[{tipoDocumento:'16',numero:'RECIBO-001',fechaEmision:originalIssueDate,codigo:'04'}];
    }
    if(isExport)payload.receptor={tipoIdentificacion:'05',numeroIdentificacion:'US-TAX-8',nombre:'Cliente extranjero',otrasSenasExtranjero:'Dirección de prueba'};
    if(isRep)payload.detalle=[{detalle:'Abono de factura',subtotal:100}];
    source={id,kind,revision:'101',actor:4,number:'DOCUMENTO-'+id,subsidiary_id:24,date:'2026-12-08',total:isRep?100:100+netTax,currency:'CRC',
      company:{emisorLegalId:'3101000000',codigoActividad:'6201.0'},party:payload.receptor,
      lines:[{...line,tarifa:netTax,impuestoERP:netTax,impuesto:{codigo:'01',codigoTarifa:isExport?'10':'08'}}],
      related:type==='02'||isRep?[{type:'01',date:'2026-12-08',key:originalKey,
        amount:100,number:'FACTURA',receiverId:'3101000001',saleCondition:'10'}]:[],
      issuedDocument:{id:replaceId,type,state:'rejected',providerId:'rejected-'+type,
        clave:'506'+'3'.repeat(47),consecutivo:'00100001'+type+'0000000001',payload}};
    const run=(action,values={})=>electronicInvoicing('Bearer test-user',action,{kind,type,id,...values});
    const issued=await run('preview');
    assert.equal(issued.issuedDocument.canReplace,true);
    await assert.rejects(()=>run('validate',{payload}),{status:409});
    if(kind==='sale')await assert.rejects(()=>run('preview',{type:type==='01'?'04':'01',replaceId}),{status:409});

    const draft=await run('preview',{replaceId});
    assert.equal(draft.replacement.id,replaceId);
    if(type==='02'){
      assert.equal(draft.payload.referencia[0].fechaEmision,originalIssueDate);
      assert.ok(draft.lockedFields.includes('referencia.0.fechaEmision'));
    }
    if(isRep){
      assert.equal(draft.payload.condicionVenta,'11');
      assert.equal(draft.payload.referencia[0].codigo,'17');
      assert.equal(draft.payload.referencia[0].fechaEmision,originalIssueDate);
      source.related[0].saleCondition='02';
      assert.match((await run('validate',{replaceId,payload:draft.payload})).issues.join(' '),/pago diferido/);
      source.related[0].saleCondition='10';
    }else{
      const invalid=await run('validate',{replaceId,payload:{...draft.payload,detalle:[{...line,precioUnitario:50}]}});
      assert.match(invalid.issues.join(' '),/precio deben coincidir/);
    }
    if(isExport){
      const invalid=await run('validate',{replaceId,payload:{...draft.payload,detalle:[{...line,impuesto:[{codigo:'01',codigoTarifa:'11',tarifa:0,monto:0}]}]}});
      assert.match(invalid.issues.join(' '),/tarifa IVA 10/);
    }
    if(type==='08'){
      const invalid=await run('validate',{replaceId,payload:{...draft.payload,referencia:[{...payload.referencia[0],tipoDocumento:'06'}]}});
      assert.match(invalid.issues.join(' '),/proveedor no domiciliado/);
    }
    const review=await run('validate',{replaceId,payload:draft.payload});
    assert.deepEqual(review.issues,[]);
    const result=await run('emit',{...review,replaceId,payload:draft.payload});
    assert.equal(result.consecutivo,'00100001'+type+'0000000002');
    const reserve=tracking.at(-2);
    assert.equal(reserve.p_action,'reserve');
    assert.deepEqual([reserve.p.kind,reserve.p.type,reserve.p.sourceId,reserve.p.replaceId],[kind,type,id,replaceId]);
    if(type==='02')assert.equal(reissued.at(-1).referencia[0].fechaEmision,originalIssueDate);
    source.issuedDocument.state='accepted';
    assert.equal((await run('preview')).issuedDocument.canReplace,undefined);
    await assert.rejects(()=>run('preview',{replaceId}),{status:409});
  }
  assert.equal(reissued.length,6);
});

test('a rejected receiver message issues a new message and can only override the same provider rejection',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service',
    FACTURAENCR_SANDBOX_24_API_KEY:'test-key',FACTURAENCR_SANDBOX_24_API_SECRET:'test-secret'};
  const previousFetch=globalThis.fetch;
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  t.after(()=>{globalThis.fetch=previousFetch;for(const key of Object.keys(env))delete process.env[key];});
  const replaceId='cb2d5225-6056-407b-9320-e85016b38dc0';
  const party={tipoIdentificacion:'02',numeroIdentificacion:'3101000001',nombre:'Proveedor de prueba'};
  const originalKey='506081226'+party.numeroIdentificacion.padStart(12,'0')+'1'.repeat(29);
  const rejectedKey='506'+'3'.repeat(47), rejectedProviderId='rejected-message';
  const tracking=[],posts=[];
  let remoteStatus='accepted', source, currentMessage=rejectedProviderId;
  globalThis.fetch=async(input,init)=>{
    const path=new URL(input).pathname;
    if(path.endsWith('/gentia_fe_cr_context'))return Response.json(source);
    if(path.endsWith('/gentia_fe_cr_replace_document')||path.endsWith('/gentia_fe_cr_track')){
      tracking.push(JSON.parse(init.body));
      return Response.json({id:'fiscal-attempt'});
    }
    if(path.endsWith('/auth/verify'))return Response.json({ok:true,apiKey:{environment:'sandbox',scopes:['documents:read','documents:write']}});
    if(path.endsWith('/certificates'))return Response.json({items:[{environment:'sandbox',status:'active',estadoFirma:'usable',notAfter:'2038-01-01',emisor:{numeroIdentificacion:'3101000000'}}]});
    if(path.endsWith('/documents/'+rejectedProviderId))return Response.json({environment:'sandbox',status:remoteStatus,clave:rejectedKey});
    if(path.endsWith('/documents/mensaje-receptor')){
      const payload=JSON.parse(init.body),idempotency=new Headers(init.headers).get('Idempotency-Key');
      posts.push({payload,idempotency});
      if(!payload.allowResend)return Response.json({error:'mr_already_sent',existing:{documentId:currentMessage}},{status:409});
      return Response.json({documentId:'new-message',clave:'506'+'4'.repeat(47),
        consecutivo:'00100001'+source.issuedDocument.type+'0000000002',environment:'sandbox',status:'queued'},{status:202});
    }
    throw Error('Unexpected request: '+path);
  };
  for(const type of ['05','06','07']){
    const payload={claveOriginal:originalKey,fechaEmisionDoc:'2026-12-08T12:12:20-06:00',emisor:party,totalFactura:113,
      detalleMensaje:'Detalle corregido del proveedor',...(type==='06'?{montoTotalImpuesto:13,montoTotalImpuestoAcreditar:10,
        montoTotalImpuestoAplicarGastoCosto:3,montoTotalDeGastoAplicable:100}:{})};
    source={id:120,kind:'purchase',revision:'101',actor:4,number:'FACTURA-PROVEEDOR',subsidiary_id:24,date:'2026-12-08',
      total:113,currency:'CRC',company:{emisorLegalId:'3101000000'},party,lines:[],related:[],
      issuedDocument:{id:replaceId,type,state:'rejected',providerId:rejectedProviderId,clave:rejectedKey,consecutivo:'00100001'+type+'0000000001',payload}};
    const run=(action,values={})=>electronicInvoicing('Bearer test-user',action,{kind:'purchase',type,id:120,replaceId,...values});
    const preview=await run('preview');
    assert.ok(preview.lockedFields.includes('claveOriginal'));
    const wrongDate=await run('validate',{payload:{...preview.payload,fechaEmisionDoc:'2026-12-09T12:12:20-06:00'}});
    assert.match(wrongDate.issues.join(' '),/fecha que figura en su clave fiscal/);
    const tampered={...preview.payload,claveOriginal:'9'.repeat(50),allowResend:true};
    const validated=await run('validate',{payload:tampered});
    assert.deepEqual(validated.issues,[]);
    assert.equal(validated.payload.claveOriginal,originalKey);
    assert.equal(validated.payload.allowResend,undefined);
    const request={...validated,payload:tampered};
    remoteStatus='accepted';
    const previouslySent=posts.length;
    await assert.rejects(()=>run('emit',request),{status:409});
    assert.equal(posts.length,previouslySent);
    remoteStatus='rejected';
    currentMessage='other-message';
    await assert.rejects(()=>run('emit',request),{status:409});
    assert.equal(posts.at(-1).payload.allowResend,undefined);
    assert.equal(tracking.at(-1).p_action,'discard');
    currentMessage=rejectedProviderId;
    assert.equal((await run('emit',request)).state,'queued');
    assert.deepEqual(posts.slice(-2).map(x=>[x.idempotency,x.payload.claveOriginal,x.payload.allowResend]),[
      ['fiscal-attempt',originalKey,undefined],['fiscal-attempt-correction',originalKey,true]
    ]);
  }
});

test('validates a finalized sale, signs the review and emits once in sandbox',async t=>{
  const env={
    SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service',
    FACTURAENCR_SANDBOX_24_API_KEY:'test-key',FACTURAENCR_SANDBOX_24_API_SECRET:'test-secret'
  };
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;for(const key of Object.keys(env))delete process.env[key];});
  const source={
    id:9,revision:'101',actor:4,kind:'sale',number:'FAC-TEST',subsidiary_id:24, date:'2026-12-07',total:113,currency:'CRC',functionalCurrency:'CRC',
    company:{emisorLegalId:'3101000000',codigoActividad:'6201.0'},
    party:{nombre:'Cliente de prueba',tipoIdentificacion:'02',numeroIdentificacion:'3101000001',correoElectronico:'cliente@example.test',codigoActividad:'6920.0'},
    saleTerms:{name:'Neto 30',days:30},
    lines:[{cantidad:1,precioUnitario:100,detalle:'Servicio de ejemplo',tarifa:13,impuestoERP:13,producto:{codigoCabys:'8314300000000',unidadMedida:'Sp'},impuesto:{codigo:'01',codigoTarifa:'08'}}],
    related:[]
  };
  const auth='Bearer test-user';
  const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
  const tracking=[];
  let posts=0,mode='sandbox';
  globalThis.fetch=async (input,init)=>{
    const url=new URL(input);
    if(url.hostname==='supabase.example.test'){
      if(url.pathname.endsWith('/gentia_fe_cr_context')){
        const request=JSON.parse(init.body);
        if(request.p_action==='sources'){
          assert.equal(request.p_data.type,'01');
          return json([]);
        }
        return json(source);
      }
      const body=JSON.parse(init.body);tracking.push(body.p_action);
      return json(body.p_action==='reserve'?posts?null:{id:'attempt-1'}:{id:'attempt-1'});
    }
    assert.equal(url.hostname,'api.facturaencr.com');
    const headers=new Headers(init.headers);assert.equal(headers.get('X-API-Secret'),'test-secret');
    if(url.pathname.endsWith('/auth/verify'))return json({ok:true,apiKey:{environment:mode,scopes:['documents:read','documents:write']}});
    if(url.pathname.endsWith('/certificates'))return json({items:[{environment:'sandbox',status:'active',estadoFirma:'usable',notAfter:'2038-01-01',emisor:{numeroIdentificacion:'3101000000'}}]});
    if(url.pathname.endsWith('/catalogs/cabys'))return json({items:[{codigo:'8314300000000'}]});
    if(url.pathname.endsWith('/documents/factura')){
      posts++;
      const body=JSON.parse(init.body);
      assert.equal(body.environment,'sandbox');
      assert.equal(body.emisorLegalId,'3101000000');
      assert.equal(body.exchangeRate,1);
      assert.equal(body.condicionVenta,'02');
      assert.equal(body.plazoCredito,'30');
      assert.equal(body.receptor.codigoActividad,'6920.0');
      assert.equal(body.codigoActividadReceptor,undefined);
      assert.equal(headers.get('Idempotency-Key'),'attempt-1');
      return json({documentId:'123abc',environment:'sandbox',clave:'test-clave',consecutivo:'test-number',status:'queued'},202);
    }
    throw Error('Unexpected request: '+url.pathname);
  };
  const input={kind:'sale',type:'01',id:9};
  assert.deepEqual(await electronicInvoicing(auth,'sources',input),[]);
  await assert.rejects(()=>electronicInvoicing(auth,'sources',{kind:'sale',type:'03'}),{status:400});
  source.draft={condicionVenta:'01',codigoActividadReceptor:'6201.0',receptor:{correoElectronico:'fiscal@example.test'},detalle:[{cantidad:1,precioUnitario:100,detalle:'Servicio de ejemplo',codigoCabys:'8314300000000',unidadMedida:'Sp'}]};
  const reopened=await electronicInvoicing(auth,'preview',input);
  assert.deepEqual(reopened.payload.detalle[0].impuesto,[{codigo:'01',codigoTarifa:'08',tarifa:13,monto:13}]);
  assert.equal(reopened.payload.plazoCredito,undefined);
  assert.equal(reopened.payload.receptor.nombre,'Cliente de prueba');
  assert.equal(reopened.payload.receptor.correoElectronico,'fiscal@example.test');
  assert.equal(reopened.payload.receptor.codigoActividad,'6201.0');
  assert.equal(reopened.payload.codigoActividadReceptor,undefined);
  source.draft.detalle[0].impuesto=[{codigo:'01',codigoTarifa:'03',tarifa:2,monto:2}];
  const manual=await electronicInvoicing(auth,'preview',input);
  assert.equal(manual.payload.detalle[0].impuesto[0].codigoTarifa,'03');
  delete source.draft;
  const draft=await electronicInvoicing(auth,'preview',input);
  assert.equal(draft.payload.condicionVenta,'02');
  assert.equal(draft.payload.plazoCredito,'30');
  const payload={...draft.payload,medioPago:['04'],environment:'production',emisorLegalId:'111111111'};
  const bad=await electronicInvoicing(auth,'validate',{...input,payload:{...payload,detalle:[{...payload.detalle[0],precioUnitario:50}]}});
  assert.ok(bad.issues.some(x=>x.includes('precio')));
  const wrongTariff={...payload.detalle[0].impuesto[0],codigoTarifa:'03'};
  const mismatched=await electronicInvoicing(auth,'validate',{...input,payload:{...payload,detalle:[{...payload.detalle[0],impuesto:[wrongTariff]}]}});
  assert.ok(mismatched.issues.some(x=>x.includes('código de tarifa de Hacienda')));
  mode='production';
  assert.match((await electronicInvoicing(auth,'validate',{...input,payload})).issues.join(),/AJENA A SANDBOX/);
  mode='sandbox';
  const validation=await electronicInvoicing(auth,'validate',{...input,payload});
  assert.deepEqual(validation.issues,[]);
  await assert.rejects(()=>electronicInvoicing(auth,'emit',{...input,...validation,payload:{...payload,observaciones:'Cambio'}}),/Valide nuevamente/);
  assert.equal((await electronicInvoicing(auth,'emit',{...input,...validation,payload})).state,'queued');
  await assert.rejects(()=>electronicInvoicing(auth,'emit',{...input,...validation,payload}),error=>error.status===409&&error.message.includes('envío'));
  assert.equal(posts,1);
  assert.deepEqual(tracking,['reserve','settle','reserve']);

  source.party.exoneraciones=[{
    tipoDocumento:'03',numeroDocumento:'LEY-TEST',nombreInstitucion:'01',fechaEmision:'2026-01-01T08:00:00-06:00',
    articulo:8,inciso:0,tarifaExonerada:5,vigenciaDesde:'2026-01-01',vigenciaHasta:'2038-01-01',
    aplicaTodos:false,cabys:['8314300000000']
  }];
  source.total=108;
  source.lines[0].impuestoERP=8;
  source.lines[0].tarifa=8;
  const exempt=await electronicInvoicing(auth,'preview',input);
  const tax=exempt.payload.detalle[0].impuesto[0];
  assert.deepEqual([tax.tarifa,tax.monto,tax.exoneracion.montoExoneracion],[13,13,5]);
  assert.equal(tax.exoneracion.inciso,0);
  assert.equal(tax.exoneracion.cabys,undefined);
  assert.equal(tax.exoneracion.vigenciaHasta,undefined);
  for(const [type,expected] of [['04',5],['09',undefined]]){
    const result=await electronicInvoicing(auth,'preview',{...input,type});
    assert.equal(result.payload.detalle[0].impuesto[0].exoneracion?.montoExoneracion,expected);
  }
  const exemptPayload={...exempt.payload,medioPago:['04']};
  assert.deepEqual((await electronicInvoicing(auth,'validate',{...input,payload:exemptPayload})).issues,[]);
  source.lines[0].impuestoERP=13;
  assert.match((await electronicInvoicing(auth,'validate',{...input,payload:exemptPayload})).issues.join(),/impuesto neto/);
  source.lines[0].impuestoERP=8;
  source.party.exoneraciones[0].vigenciaHasta='2026-01-02';
  assert.match((await electronicInvoicing(auth,'validate',{...input,payload:exemptPayload})).issues.join(),/no corresponde a la línea o a la fecha/);

  source.issuedDocument={type:'01',state:'accepted',consecutivo:'00100001010000000001',payload};
  const issued=await electronicInvoicing(auth,'preview',{...input,type:'04'});
  assert.deepEqual(issued.issuedDocument,{type:'01',state:'accepted',consecutivo:'00100001010000000001'});
  assert.deepEqual(issued.payload,payload);
  for(const action of ['draft-save','validate','emit']){
    await assert.rejects(()=>electronicInvoicing(auth,action,{...input,payload,...validation}),{status:409});
  }
  assert.equal(posts,1);
});

test('invoice FX uses the issuance date and ignores editable and historic draft rates',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',BCCR_TOKEN:'test-bccr'};
  const original=globalThis.fetch;
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  t.after(()=>{globalThis.fetch=original;for(const key of Object.keys(env))delete process.env[key];});
  const source={
    id:9,kind:'sale',number:'FAC-TEST',date:'2026-12-07',total:100,currency:'USD',functionalCurrency:'USD',exchange_rate:1,
    company:{emisorLegalId:'3101000000'},party:{nombre:'Cliente de prueba',tipoIdentificacion:'02',numeroIdentificacion:'3101000001'},
    saleTerms:{name:'Contado',days:0},lines:[{cantidad:1,precioUnitario:100,detalle:'Servicio',producto:{codigoCabys:'8314300000000',unidadMedida:'Sp'}}],related:[],
    draft:{exchangeRate:999},bccrSellRate:447.26
  };
  const calls=[];
  globalThis.fetch=async(input)=>{
    const url=new URL(input);
    if(url.hostname==='supabase.example.test'){
      assert.match(url.pathname,/gentia_fe_cr_context$/);
      return Response.json(source);
    }
    assert.equal(url.hostname,'apim.bccr.fi.cr');
    assert.match(url.pathname,/318\/series$/);
    const day=url.searchParams.get('fechaInicio');
    assert.equal(url.searchParams.get('fechaFin'),day);
    calls.push(day);
    return Response.json({estado:true,datos:[{series:[{fecha:'2026-12-06T00:00:00',valorDatoPorPeriodo:448.15}]}]});
  };
  const auth='Bearer synthetic-user',input={kind:'sale',type:'01',id:9};
  const registered=await electronicInvoicing(auth,'preview',input);
  assert.equal(registered.payload.exchangeRate,447.26);
  assert.equal(registered.fiscalExchange.date,'2026-12-07');
  assert.deepEqual(calls,[]);

  // The explicit emission instant is still December 6 in Costa Rica.
  source.draft.fechaEmision='2026-12-07T03:00:00Z';
  const contingency=await electronicInvoicing(auth,'preview',input);
  assert.equal(contingency.payload.exchangeRate,448.15);
  assert.equal(contingency.fiscalExchange.date,'2026-12-06');

  delete source.bccrSellRate;
  delete source.draft.fechaEmision;
  const missing=await electronicInvoicing(auth,'validate',{...input,payload:{...registered.payload,exchangeRate:999}});
  assert.equal(missing.token,undefined);
  assert.match(missing.issues.join(),/BCCR para 2026-12-07/);
  assert.deepEqual(calls,['2026/12/06','2026/12/07']);
});

test('Hacienda lookup uses only the current fiscal record and caches active activities',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon'};
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;for(const key of Object.keys(env))delete process.env[key];});
  const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
  let queries=0;
  globalThis.fetch=async (input,init)=>{
    const url=new URL(input);
    if(url.hostname==='supabase.example.test'){
      assert.equal(url.pathname,'/rest/v1/rpc/gentia_fe_cr_context');
      const request=JSON.parse(init.body);
      assert.equal(request.p_action,'profiles');
      assert.equal(request.p_kind,'company');
      return json(request.p_id===41?[{id:41,identification:'3-101-000042',data:{}}]:[]);
    }
    assert.equal(url.origin,'https://api.hacienda.go.cr');
    assert.equal(url.pathname,'/fe/ae');
    assert.equal(url.searchParams.get('identificacion'),'3101000042');
    assert.equal(init.headers.Authorization,undefined);
    queries++;
    return json({nombre:'SOCIEDAD DE PRUEBA',tipoIdentificacion:'02',actividades:[
      {codigo:'7830.0',descripcion:'Recursos humanos',estado:'A',tipo:'P'},
      {codigo:'8220.0',descripcion:'Centros de llamadas',estado:'A',tipo:'S'},
      {codigo:'5300.0',descripcion:'Actividad inactiva',estado:'I',tipo:'S'}
    ],situacion:{administracionTributaria:'San José'}});
  };
  const auth='Bearer test-user',input={kind:'company',id:41,identification:'3-101-000042'};
  await assert.rejects(()=>electronicInvoicing(auth,'taxpayer-lookup',{...input,id:44}),error=>error.status===403);
  await assert.rejects(()=>electronicInvoicing(auth,'taxpayer-lookup',{...input,identification:'3101000043'}),error=>error.status===409);
  assert.equal(queries,0);
  const result=await electronicInvoicing(auth,'taxpayer-lookup',input);
  assert.deepEqual(result,{type:'02',name:'SOCIEDAD DE PRUEBA',activities:[
    {code:'7830.0',name:'Recursos humanos',primary:true},{code:'8220.0',name:'Centros de llamadas',primary:false}
  ]});
  assert.deepEqual(await electronicInvoicing(auth,'taxpayer-lookup',input),result);
  assert.equal(queries,1);
});

test('reads a subsidiary’s Vault pair on the server and skips provider calls for an incomplete pair',async t=>{
  const env={SUPABASE_URL:'https://supabase.example.test',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service'};
  for(const [key,value] of Object.entries(env))process.env[key]=value;
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;for(const key of Object.keys(env))delete process.env[key];});
  const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  let pair={key:'vault-test-key'}, environment='sandbox', external=0, reads=0;
  globalThis.fetch=async (input,init)=>{
    const url=new URL(input);
    const headers=new Headers(init.headers);
    if(url.hostname==='supabase.example.test'){
      if(url.pathname.endsWith('/gentia_fe_cr_context')){
        assert.equal(headers.get('Authorization'),'Bearer test-user');
        return json({id:29,identification:'3101000000',data:{}});
      }
      assert.ok(url.pathname.endsWith('/gentia_fe_cr_vault_credentials'));
      assert.equal(headers.get('Authorization'),'Bearer test-service');
      assert.deepEqual(JSON.parse(init.body),{p_subsidiary_id:29});
      reads++;
      return json(pair);
    }
    assert.equal(url.hostname,'api.facturaencr.com');
    assert.equal(headers.get('X-API-Key'),'vault-test-key');
    assert.equal(headers.get('X-API-Secret'),'vault-test-secret');
    external++;
    if(url.pathname.endsWith('/auth/verify'))return json({ok:true,apiKey:{environment,scopes:['documents:write','documents:read']}});
    assert.ok(url.pathname.endsWith('/certificates'));
    return json({items:[{environment:'sandbox',status:'active',notAfter:'2038-01-01',emisor:{numeroIdentificacion:'3101000000'}}]});
  };
  const verify=()=>electronicInvoicing('Bearer test-user','connection',{});
  assert.deepEqual(await verify(),{state:'FALTA X-API-SECRET',active:false,environment:'sandbox'});
  assert.equal(external,0);
  pair={...pair,secret:'vault-test-secret'};
  assert.deepEqual(await verify(),{state:'ACTIVA EN SANDBOX',active:true,environment:'sandbox'});
  assert.equal(external,2);
  assert.equal(reads,2);
  environment='production';
  assert.equal((await verify()).active,false);
  assert.equal(external,3);
});

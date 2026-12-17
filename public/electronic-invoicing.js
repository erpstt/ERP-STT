import {fiscalStatus,renderHaciendaResponse} from './electronic-invoicing-status.js?v=20261208-hacienda-diagnostics';
import {getTerritorialCatalog,renderTerritory} from './electronic-invoicing-territory.js?v=1';
import {renderCabysField} from './electronic-invoicing-cabys.js?v=1';
import {fiscalUnits} from './electronic-invoicing-units.js?v=1';

const $ = id => document.getElementById(id);
const params=new URLSearchParams(location.search);
const receiverMessageTypes=new Set(['05','06','07']);
const embeddedProfile=params.get('embedded')==='1'&&params.get('page')==='fichas'&&/^\d+$/.test(params.get('entityId')??'');
if(embeddedProfile)document.body.classList.add('embedded-profile');
const masterFields={
  company:[['emisorLegalId','Cédula del emisor'],['tipoIdentificacion','Tipo de identificación'],['nombre','Razón social'],['codigoActividad','Actividad económica'],['correoElectronico','Correo fiscal'],['branchCode','Sucursal (3 dígitos)'],['terminalCode','Terminal (5 dígitos)']],
  customer:[['tipoIdentificacion','Tipo de identificación'],['numeroIdentificacion','Número de identificación'],['nombre','Nombre fiscal'],['codigoActividad','Actividad económica'],['correoElectronico','Correo fiscal'],['otrasSenasExtranjero','Dirección en el exterior']],
  supplier:[['tipoIdentificacion','Tipo de identificación'],['numeroIdentificacion','Número de identificación'],['nombre','Nombre fiscal'],['codigoActividad','Actividad económica'],['correoElectronico','Correo fiscal'],['otrasSenasExtranjero','Dirección en el exterior']],
  product:[['codigoCabys','Código CABYS'],['unidadMedida','Unidad de medida de Hacienda']],
  tax:[['codigo','Código de impuesto de Hacienda'],['codigoTarifa','Código de tarifa IVA']]
};
const identificationNames={
  '01':'Cédula física','02':'Cédula jurídica',
  '03':'DIMEX (Documento de Identidad Migratorio para Extranjeros)',
  '04':'NITE (Número de Identificación Tributaria Especial)',
  '05':'Extranjero no domiciliado','06':'No contribuyente'
};
const saleConditionNames={
  '01':'Contado','02':'Crédito','03':'Consignación','04':'Apartado','05':'Arrendamiento con opción de compra',
  '06':'Arrendamiento en función financiera','07':'Cobro a favor de terceros','08':'Servicios prestados al Estado',
  '09':'Pago de servicios prestados al Estado','10':'Venta a crédito en IVA hasta 90 días',
  '11':'Pago de venta a crédito en IVA hasta 90 días','12':'Venta de mercancía no nacionalizada',
  '13':'Venta de bienes usados por no contribuyente','14':'Arrendamiento operativo','15':'Arrendamiento financiero','99':'Otra condición'
};
const paymentMethodNames={
  '01':'Efectivo','02':'Tarjeta','03':'Cheque','04':'Transferencia o depósito bancario',
  '05':'Recaudado por terceros','06':'SINPE Móvil','07':'Plataforma digital','99':'Otro medio de pago'
};
const codeLabels=names=>Object.fromEntries(Object.entries(names).map(([code,name])=>[code,code+' · '+name]));
// Hacienda v4.4, notas 8 y 8.1.
const taxCodeNames={
  '01':'Impuesto al Valor Agregado (IVA)','02':'Impuesto selectivo de consumo','03':'Impuesto a los combustibles',
  '04':'Impuesto a bebidas alcohólicas','05':'Impuesto a bebidas sin alcohol y jabones de tocador',
  '06':'Impuesto a productos de tabaco','07':'IVA de cálculo especial','08':'IVA de bienes usados',
  '12':'Impuesto al cemento','99':'Otros impuestos'
};
const vatTariffNames={
  '01':'0 % con derecho a crédito','02':'1 %','03':'2 %','04':'4 %',
  '05':'Transitorio 0 %','06':'Transitorio 4 %','07':'Transitorio 8 %','08':'13 %',
  '09':'0,5 %','10':'Exento','11':'0 % sin derecho a crédito'
};
const fiscalParties=['company','customer','supplier'];
const types={
  '01':['Factura electrónica','sale'],'02':['Nota de débito','debit'],'03':['Nota de crédito','credit'],
  '04':['Tiquete electrónico','sale'],'05':['Mensaje receptor – Aceptación','purchase'],
  '06':['Mensaje receptor – Aceptación parcial','purchase'],'07':['Mensaje receptor – Rechazo','purchase'],
  '08':['Factura electrónica de compra','purchase'],'09':['Factura electrónica de exportación','sale'],
  '10':['Recibo electrónico de pago','payment']
};
const exemptionTypes={
  '01':'Compras autorizadas por Tributación','02':'Ventas a diplomáticos','03':'Ley especial','04':'Autorización local genérica',
  '05':'Transitorio V','06':'Turismo inscrito ante el ICT','07':'Transitorio XVII','08':'Zona franca',
  '09':'Servicios complementarios de exportación','10':'Órgano municipal','11':'Autorización local concreta','99':'Otro tipo'
};
const exemptionInstitutions={
  '01':'Ministerio de Hacienda','02':'Relaciones Exteriores y Culto','03':'Agricultura y Ganadería','04':'Economía, Industria y Comercio',
  '05':'Cruz Roja','06':'Bomberos','07':'Obras del Espíritu Santo','08':'Fecrunapa','09':'EARTH','10':'INCAE',
  '11':'Junta de Protección Social','12':'Aresep','99':'Otra institución'
};
let validation=null, records=[], profile={}, draft=null, busy=false, territorialCatalog=null;
let connectionCompanyId=null;
const connectionMessages={
  'SIN CREDENCIALES':['warning','Credenciales pendientes','Configura la llave y el secreto SANDBOX de la sociedad en Supabase Vault.'],
  'FALTA X-API-KEY':['warning','Falta la llave de API','Guarda el X-API-Key en Supabase Vault.'],
  'FALTA X-API-SECRET':['warning','Falta el secreto de API','Guarda el X-API-Secret en Supabase Vault.'],
  'CREDENCIALES INVÁLIDAS':['error','Credenciales inválidas','Comprueba que la llave y el secreto correspondan al mismo par en FacturaenCR.'],
  'CREDENCIAL AJENA A SANDBOX':['warning','Credencial de otro entorno','Usa una llave de FacturaenCR habilitada para SANDBOX.'],
  'FALTAN PERMISOS EN FACTURAENCR':['warning','Permisos insuficientes','En FacturaenCR, revisa que la llave tenga permisos de lectura y emisión de documentos.'],
  'CUENTA DEL PROVEEDOR SUSPENDIDA':['error','Cuenta suspendida en FacturaenCR','Revisa el estado de la cuenta con el proveedor.'],
  'FALTA CÉDULA DEL EMISOR':['warning','Identificación pendiente','Guarda la cédula del emisor en la ficha fiscal de la sociedad.'],
  'FALTA CERTIFICADO VIGENTE PARA EL EMISOR':['warning','Certificado pendiente','Comprueba en FacturaenCR la vigencia del certificado SANDBOX y la identificación del emisor.'],
  'NO SE PUDO VERIFICAR EL CERTIFICADO':['error','Certificado sin verificar','FacturaenCR no pudo confirmar el certificado. Intenta nuevamente.'],
  'PROVEEDOR NO DISPONIBLE':['error','FacturaenCR no está disponible','Intenta verificar la conexión en unos minutos.']
};
function notify(message,error=false){
  $('notice').textContent=message;
  $('notice').hidden=!message;
  $('notice').toggleAttribute('data-error',error);
}
function node(tag,content){
  const item=document.createElement(tag);
  if(content!==undefined)item.textContent=content;
  return item;
}
const typeOf=()=> $('documentType').value;
const sourceKind=()=>types[typeOf()][1];
async function api(action,input={},download=false){
  const token=localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token');
  const device=localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token');
  const response=await fetch('/api/electronic-invoicing/'+action,{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(token??''),...(device?{'X-Device-Token':device}:{})},
    body:JSON.stringify(input)
  });
  if(download&&response.ok)return response.blob();
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw Error(body?.error?.message||'No se pudo completar la solicitud.');
  return body;
}
async function run(button,work) {
  if(busy)return;
  busy=true;
  if(button)button.disabled=true;
  notify('');
  try{await work();}
  catch(error){notify(error.message,true);}
  finally{busy=false;if(button)button.disabled=button===$('emit')&&!validation;}
}
function choose(select,value,label){
  const option=node('option',label);option.value=value;select.append(option);
}
function field(container,name,label,value,change,rule={}){
  let input;
  if(Array.isArray(rule.enum)){
    input=node('select');choose(input,'','Seleccione');
    for(const code of rule.enum)choose(input,String(code),rule.labels?.[code]??String(code));
  }else{
    input=node('input');
    input.type=rule.inputType??(['integer','number'].includes(rule.type)?'number':'text');
    if(input.type==='number')input.step='any';
  }
  input.value=value??'';
  input.name=name;
  input.setAttribute('aria-label',label);
  input.required=rule.required===true&&!rule.locked;
  const wrapper=node('label',label);
  wrapper.append(input);container.append(wrapper);
  if(rule.locked){
    if(input.tagName==='SELECT')input.disabled=true;else input.readOnly=true;
  }else input.addEventListener('input',()=>change(input.value===''?undefined:input.type==='number'?Number(input.value):input.value));
  return input;
}
function nested(target,key,prop,value){
  target[key]??={};
  if(value===undefined)delete target[key][prop];else target[key][prop]=value;
  if(!Object.keys(target[key]).length)delete target[key];
}
function invalidate(){
  validation=null;
  $('emit').disabled=true;
}
function payload(){return JSON.parse($('payload').value);}
function fieldChange(fn){
  invalidate();
  try{
    const data=payload();
    fn(data);
    $('payload').value=JSON.stringify(data,null,2);
    return data;
  }catch{notify('Corrija los campos adicionales para continuar.',true);}
}
function issueGroup(container,title){
  const group=node('fieldset');group.className='issue-group';
  const fields=node('div');fields.className='issue-field-grid';
  group.append(node('legend',title),fields);container.append(group);
  return fields;
}
function renderCreditPayments(container,value,makeField,locked){
  const methods=value.medioPago?.length?value.medioPago:[null];
  methods.forEach((raw,index)=>{
    const method=typeof raw==='string'?{tipo:raw}:raw??{};
    const prefix='medioPago.'+index;
    const suffix=methods.length>1?' '+(index+1):'';
    const update=(key,next)=>fieldChange(p=>{
      const item=p.medioPago?.[index];
      const current=typeof item==='string'?{tipo:item}:{...item};
      if(next===undefined)delete current[key];else current[key]=next;
      if(key==='tipo'&&next!=='99')delete current.otros;
      if(!current.tipo){
        p.medioPago?.splice(index,1);
        if(!p.medioPago?.length)delete p.medioPago;
        return;
      }
      p.medioPago??=[];
      p.medioPago[index]=current;
    });
    const selector=makeField(container,prefix+'.tipo','Medio de pago'+suffix,method.tipo,next=>{
      const updated=update('tipo',next);
      if(!next&&methods.length>1&&updated){draftFields(updated);return;}
      other.parentElement.hidden=next!=='99';
      if(next!=='99')other.value='';
    },{enum:Object.keys(paymentMethodNames),labels:codeLabels(paymentMethodNames),locked:locked.has(prefix)});
    const other=makeField(container,prefix+'.otros','Descripción del medio de pago'+suffix,
      method.otros,next=>update('otros',next));
    other.parentElement.hidden=method.tipo!=='99';
    if(methods.length>1||method.monto!==undefined)
      makeField(container,prefix+'.monto','Importe del medio de pago'+suffix,method.monto,next=>update('monto',next),{type:'number'});
    if(!method.tipo&&!draft.issuedDocument){
      const hint=node('small','La factura original no tiene un medio de pago registrado.');
      hint.className='issue-rate-help';hint.id='creditPaymentHelp';
      selector.setAttribute('aria-describedby',hint.id);selector.parentElement.append(hint);
    }
  });
}
function draftFields(value){
  const block=$('documentFields');
  block.replaceChildren();
  const commercial=issueGroup(block,'Datos del comprobante');
  const type=draft.type;
  const locked=new Set(draft.lockedFields??[]);
  const documentField=(container,name,label,initial,change,rule={})=>
    field(container,name,label,initial,change,{...rule,locked:Boolean(draft.issuedDocument)||locked.has(name)||rule.locked});
  const setValue=(name,next)=>fieldChange(p=>next===undefined?delete p[name]:p[name]=next);
  const labels={
    condicionVenta:'Condición de venta',condicionVentaOtros:'Otra condición de venta',plazoCredito:'Plazo de crédito en días',
    exchangeRate:'Tipo de cambio a CRC',
    claveOriginal:'Clave original del proveedor',fechaEmisionDoc:'Fecha y hora del documento original',
    detalleMensaje:'Motivo de la respuesta',condicionImpuesto:'Condición del impuesto',montoTotalImpuesto:'Impuesto original',
    montoTotalImpuestoAcreditar:'IVA acreditable',montoTotalImpuestoAplicarGastoCosto:'IVA aplicado a gasto o costo',
    montoTotalDeGastoAplicable:'Gasto aplicable',observaciones:'Observaciones'
  };
  const conditional={condicionVentaOtros:undefined,plazoCredito:undefined};
  function toggleConditionFields(condition){
    for(const [name,control] of Object.entries(conditional)){
      if(!control)continue;
      const visible=name==='plazoCredito'?['02','10'].includes(condition):condition==='99';
      control.parentElement.hidden=!visible;control.disabled=!visible;
    }
  }
  for(const [name,label] of Object.entries(labels)){
    if(!draft.fields[name])continue;
    if(name==='exchangeRate'&&draft.fiscalExchange){
      const quote=draft.fiscalExchange;
      const input=documentField(commercial,name,label,quote.rate,()=>{},draft.fields[name]);
      const hint=node('small',quote.source?[quote.source,quote.date].filter(Boolean).join(' · '):'Cotización pendiente de verificar');
      hint.id='fiscalExchangeHelp';hint.className='issue-rate-help';
      input.readOnly=true;input.setAttribute('aria-describedby',hint.id);
      input.parentElement.append(hint);
      continue;
    }
    if(name==='exchangeRate'&&draft.currency==='CRC'&&value.exchangeRate===undefined)continue;
    const rule=name==='condicionVenta'?{...draft.fields[name],labels:codeLabels(saleConditionNames),required:true}:draft.fields[name];
    const input=documentField(commercial,name,label,value[name],next=>{
      if(name!=='condicionVenta'){setValue(name,next);return;}
      const updated=fieldChange(p=>{
        if(next)p.condicionVenta=next;else delete p.condicionVenta;
        if(next!=='99')delete p.condicionVentaOtros;
        if(!['02','10'].includes(next))delete p.plazoCredito;
        else if(p.plazoCredito===undefined&&draft.saleTerms?.days>0&&draft.saleTerms.days<=99999)p.plazoCredito=String(draft.saleTerms.days);
      });
      if(!updated)return;
      for(const key of Object.keys(conditional))if(conditional[key])conditional[key].value=updated[key]??'';
      toggleConditionFields(next);
    },rule);
    if(Object.hasOwn(conditional,name))conditional[name]=input;
    if(name==='plazoCredito'){input.inputMode='numeric';input.maxLength=5;input.required=!input.readOnly;}
  }
  toggleConditionFields(value.condicionVenta);
  if(draft.fields.medioPago){
    if(type==='03')renderCreditPayments(commercial,value,documentField,locked);
    else {
      const current=value.medioPago?.[0];
      const select=documentField(commercial,'paymentMethod','Medio de pago',typeof current==='string'?current:current?.tipo,next=>fieldChange(p=>next?p.medioPago=[next]:delete p.medioPago),{enum:Object.keys(paymentMethodNames),labels:codeLabels(paymentMethodNames)});
      select.title='Para pagos mixtos o código 99, complete el detalle en campos adicionales.';
      if(type==='08'&&draft.purchaseDefaults?.paymentMethodSource){
        const help=node('small',draft.purchaseDefaults.paymentMethodSource);help.className='issue-rate-help';
        select.parentElement.append(help);
      }
    }
  }
  const partyName=draft.fields.emisor?'emisor':draft.fields.receptor?'receptor':null;
  if(partyName){
    const isReceiver=partyName==='receptor',party=value[partyName]??{};
    const partyBlock=issueGroup(block,type==='08'?'Proveedor':isReceiver?'Receptor':'Proveedor original');
    const partyFields=isReceiver?masterFields.customer.slice(0,5):masterFields.customer.slice(0,3);
    for(const [key,label] of partyFields){
      if(key==='codigoActividad'&&type==='10')continue;
      const rule=key==='tipoIdentificacion'?{enum:Object.keys(identificationNames).filter(code=>isReceiver||code!=='06'),labels:codeLabels(identificationNames)}:key==='correoElectronico'?{inputType:'email'}:{};
      const initial=key==='codigoActividad'?value.codigoActividadReceptor??party[key]:party[key];
      documentField(partyBlock,partyName+'.'+key,label,initial,next=>fieldChange(p=>{
        if(key==='codigoActividad')delete p.codigoActividadReceptor;
        nested(p,partyName,key,next);
      }),rule);
    }
    if(isReceiver&&type!=='10'){
      const more=node('details'),moreFields=node('div');
      more.className='issue-contact';moreFields.className='issue-field-grid';
      more.append(node('summary','Dirección y teléfono fiscales'),moreFields);partyBlock.append(more);
      if(type==='08'&&party.ubicacion&&['provincia','canton','distrito'].some(key=>!party.ubicacion[key]))more.open=true;
      if(type==='08'&&!draft.issuedDocument)renderTerritory(moreFields,
        (container,name,label,initial,change,rule)=>documentField(container,partyName+'.'+name,label,initial,change,rule),
        territorialCatalog,{...party.ubicacion},(key,next)=>fieldChange(p=>nested(p.receptor,'ubicacion',key,next)));
      for(const [group,key,label] of [
        ['ubicacion','provincia','Provincia'],['ubicacion','canton','Cantón'],['ubicacion','distrito','Distrito'],
        ['ubicacion','barrio','Barrio o localidad'],['ubicacion','otrasSenas','Otras señas'],
        ['telefono','codigoPais','Código telefónico de país'],['telefono','numTelefono','Teléfono fiscal']
      ].filter(([group,key])=>type!=='08'||draft.issuedDocument||group!=='ubicacion'||key==='otrasSenas'))documentField(moreFields,`${partyName}.${group}.${key}`,label,party[group]?.[key],next=>fieldChange(p=>{
        p[partyName]??={};nested(p[partyName],group,key,next);
      }));
      documentField(moreFields,'receptor.otrasSenasExtranjero','Dirección en el exterior',party.otrasSenasExtranjero,next=>fieldChange(p=>nested(p,partyName,'otrasSenasExtranjero',next)));
    }
  }
  if(['02','03','08','10'].includes(type)){
    const reference=issueGroup(block,'Referencia del comprobante');
    const labels={tipoDocumento:'Tipo del comprobante original',numero:'Clave o número del comprobante original',fechaEmision:'Fecha y hora del original',codigo:'Código de referencia',razon:'Razón de referencia'};
    const firstReference=value.referencia?.[0];
    const referenceCodeNames=draft.referenceCodeNames??{};
    const defaultReason=ref=>{
      const description=Object.hasOwn(referenceCodeNames,ref.codigo)?referenceCodeNames[ref.codigo]:undefined;
      const other=ref.codigo==='99'&&typeof ref.codigoReferenciaOTRO==='string'?ref.codigoReferenciaOTRO.trim():'';
      return other||description;
    };
    let otherReason,otherDocument,reasonControl;
    const setReference=(key,next)=>{
      const updated=fieldChange(p=>{
        p.referencia??=[{}];p.referencia[0]??={};
        const ref=p.referencia[0];
        const changingCode=['03','08'].includes(type)&&key==='codigo';
        const changingDefault=changingCode||(['03','08'].includes(type)&&key==='codigoReferenciaOTRO');
        const autoFill=changingDefault&&(ref.razon==null||
          (typeof ref.razon==='string'&&(!ref.razon.trim()||ref.razon===defaultReason(ref))));
        if(next===undefined)delete ref[key];else ref[key]=next;
        if(changingCode&&next!=='99')delete ref.codigoReferenciaOTRO;
        if(type==='08'&&key==='tipoDocumento'&&next!=='99')delete ref.tipoDocRefOTRO;
        if(autoFill){
          const suggested=defaultReason(ref);
          if(suggested)ref.razon=suggested;else delete ref.razon;
        }
      });
      if(updated&&reasonControl&&key!=='razon')reasonControl.value=updated.referencia[0].razon??'';
    };
    for(const [key,label] of Object.entries(labels)){
      const isReasonCode=['03','08'].includes(type)&&key==='codigo';
      const docTypes=Object.fromEntries(Object.entries(types).map(([code,[name]])=>[code,name]));
      const rule=isReasonCode?{enum:Object.keys(referenceCodeNames),labels:codeLabels(referenceCodeNames),required:true}
        :type==='08'&&key==='tipoDocumento'
          ?{enum:Object.keys(draft.referenceDocumentNames??{}),labels:codeLabels(draft.referenceDocumentNames??{}),required:true}
        :key==='tipoDocumento'&&firstReference?.tipoDocumento&&(draft.issuedDocument||locked.has('referencia.0.tipoDocumento'))
          ?{enum:[firstReference.tipoDocumento],labels:codeLabels({...docTypes,'19':'Factura de exportación','20':'Recibo de pago'})}
          :{};
      const control=documentField(reference,'referencia.0.'+key,label,firstReference?.[key],next=>{
        setReference(key,next);
        if(isReasonCode&&otherReason){
          otherReason.parentElement.hidden=next!=='99';
          otherReason.required=next==='99'&&!draft.issuedDocument;
          if(next!=='99')otherReason.value='';
        }
        if(type==='08'&&key==='tipoDocumento'&&otherDocument){
          otherDocument.parentElement.hidden=next!=='99';otherDocument.required=next==='99'&&!draft.issuedDocument;
          if(next!=='99')otherDocument.value='';
        }
      },rule);
      if(key==='razon')reasonControl=control;
      if(isReasonCode){
        const help=node('small',type==='08'?'Seleccione el motivo de la referencia. La razón se completa con su descripción y puede ajustarla.':'Motivo fiscal de la nota. 01 corresponde a anulación y 02 a corrección de monto.');
        help.id='creditReferenceCodeHelp';help.className='issue-rate-help';
        control.setAttribute('aria-describedby',help.id);control.parentElement.append(help);
      }
    }
    if(['03','08'].includes(type)){
      otherReason=documentField(reference,'referencia.0.codigoReferenciaOTRO','Descripción del otro motivo',
        firstReference?.codigoReferenciaOTRO,next=>setReference('codigoReferenciaOTRO',next));
      otherReason.parentElement.hidden=firstReference?.codigo!=='99';
      otherReason.required=firstReference?.codigo==='99'&&!draft.issuedDocument;
      otherReason.minLength=5;otherReason.maxLength=100;
    }
    if(type==='08'){
      otherDocument=documentField(reference,'referencia.0.tipoDocRefOTRO','Descripción del otro documento',
        firstReference?.tipoDocRefOTRO,next=>setReference('tipoDocRefOTRO',next));
      otherDocument.parentElement.hidden=firstReference?.tipoDocumento!=='99';
      otherDocument.required=firstReference?.tipoDocumento==='99'&&!draft.issuedDocument;
      otherDocument.minLength=5;otherDocument.maxLength=100;
      const hint=node('small','Número y fecha tomados de la compra. Seleccione el tipo de soporte real; no se presupone el régimen fiscal del proveedor.');
      hint.className='issue-rate-help';reference.append(hint);
    }
  }
  if(type!=='10'&&Array.isArray(value.detalle))value.detalle.forEach((line,index)=>{
    const lineBlock=issueGroup(block,'Línea '+(index+1)+(line.detalle?' · '+line.detalle:''));
    lineBlock.classList.add('issue-line-fields');
    const lineLabels={codigoCabys:'CABYS',unidadMedida:'Unidad de medida',...(type==='09'?{partidaArancelaria:'Partida arancelaria'}:{})};
    for(const [key,label] of Object.entries(lineLabels))
      documentField(lineBlock,`detalle.${index}.${key}`,label,line[key],next=>fieldChange(p=>next===undefined?delete p.detalle[index][key]:p.detalle[index][key]=next),
        type==='08'&&key==='unidadMedida'?{enum:fiscalUnits.map(([code])=>code),labels:Object.fromEntries(fiscalUnits.map(([code,name])=>[code,name+' · '+code]))}:{});
    if(type==='08'){
      const hint=node('small','Se propone Unidad (Unid) cuando la compra no tiene medida fiscal. Seleccione otra si corresponde al bien o servicio.');
      hint.className='issue-rate-help';lineBlock.append(hint);
    }
    for(const [key,label] of Object.entries({codigo:'Código de impuesto',codigoTarifa:'Código de tarifa IVA',tarifa:'Tarifa',monto:'Importe del impuesto'}))
      documentField(lineBlock,`detalle.${index}.impuesto.0.${key}`,label,line.impuesto?.[0]?.[key],next=>fieldChange(p=>{
        const target=p.detalle[index];target.impuesto??=[{}];
        if(next===undefined)delete target.impuesto[0][key];else target.impuesto[0][key]=next;
      }),{type:['tarifa','monto'].includes(key)?'number':'string'});
    for(const tax of line.impuesto??[])if(tax?.exoneracion){
      const {numeroDocumento,tarifaExonerada,montoExoneracion}=tax.exoneracion;
      const exemption=node('p','Exoneración '+numeroDocumento+' · '+tarifaExonerada+' puntos de IVA · '+Number(montoExoneracion).toLocaleString('es-CR')+' '+draft.currency);
      exemption.className='issue-exemption';lineBlock.append(exemption);
    }
  });
}
function removeSourceOption(id){
  const source=$('source');
  [...source.options].find(option=>option.value===String(id))?.remove();
  if(source.options.length===1)source.options[0].textContent='No hay transacciones pendientes de emisión';
}
async function listSources(){
  const type=typeOf(),kind=sourceKind();
  const values=await api('sources',{kind,type});
  if(type!==typeOf())return;
  $('source').replaceChildren();
  choose($('source'),'',values.length?'Seleccione una transacción pendiente':'No hay transacciones pendientes de emisión');
  for(const row of values)choose($('source'),row.id,row.number+' · '+row.date);
  if(values.some(row=>String(row.id)===$('sourceId').value))$('source').value=$('sourceId').value;
}
async function loadDraft(additionalPayload,replaceId){
  const kind=sourceKind(),type=typeOf(),id=$('sourceId').value;
  const replacementId=replaceId??(draft?.id===id&&draft?.type===type?draft.replacement?.id:undefined);
  invalidate();
  if(additionalPayload===undefined)$('draft').hidden=true;
  const result=await api('preview',{kind,type,id,replaceId:replacementId,...(additionalPayload===undefined?{}:{payload:additionalPayload})});
  if(type==='08')territorialCatalog=await getTerritorialCatalog();
  if(kind!==sourceKind()||type!==typeOf()||id!==$('sourceId').value)return;
  const documentType=result.issuedDocument?.type??type;
  draft={...result,kind,type:documentType,id};
  $('sourceTitle').textContent=result.number;
  $('sourceMeta').textContent=[types[documentType][0],result.date,result.saleTerms?.name].filter(Boolean).join(' · ');
  $('sourceTotal').textContent=result.currency+' '+Number(result.total).toLocaleString('es-CR',{minimumFractionDigits:2,maximumFractionDigits:2});
  $('payload').value=JSON.stringify(result.payload,null,2);
  $('payload').readOnly=type==='03'||Boolean(result.issuedDocument);
  $('creditSupplement').hidden=type!=='03'||Boolean(result.issuedDocument);
  $('creditSupplementData').value='';
  $('issueActions').hidden=Boolean(result.issuedDocument);
  $('issuedFiscalStatus').hidden=!result.issuedDocument;
  $('issuedFiscalStatus').textContent=result.issuedDocument
    ?[fiscalStatus(result.issuedDocument),result.issuedDocument.consecutivo].filter(Boolean).join(' · '):'';
  const receiverMessage=receiverMessageTypes.has(documentType);
  $('prepareCreditReplacement').hidden=!result.issuedDocument?.canReplace;
  $('prepareCreditReplacement').textContent=receiverMessage?'Corregir y generar nuevo mensaje':'Corregir y volver a emitir';
  $('creditReplacementSummary').hidden=!result.replacement;
  $('creditReplacementSummary').textContent=result.replacement
    ?receiverMessage
      ?'Se generará un nuevo mensaje para la misma factura del proveedor. El mensaje rechazado '+result.replacement.consecutivo+' quedará en el historial.'
      :'Se sustituirá el consecutivo rechazado '+result.replacement.consecutivo+'. La emisión utilizará el asiento de esta transacción.'
    :'';
  $('emit').textContent=result.replacement?(receiverMessage?'Enviar nuevo mensaje en SANDBOX':'Emitir sustitución en SANDBOX'):'Emitir en SANDBOX';
  if(result.issuedDocument)removeSourceOption(id);
  const issues=[...(result.exemptionIssues??[]),...(result.autofillNotices??[])];
  if(result.fiscalExchange?.issue)issues.push(result.fiscalExchange.issue);
  if(result.referenceIssue)issues.push(result.referenceIssue);
  $('issues').replaceChildren(...issues.map(issue=>node('li',issue)));
  draftFields(result.payload);
  $('draft').hidden=false;
}
function addFiscalDetails(current,addition){
  if(Array.isArray(addition))return addition.map((item,index)=>addFiscalDetails(current?.[index],item));
  if(addition&&typeof addition==='object')
    return {...current,...Object.fromEntries(Object.entries(addition).map(([key,value])=>[key,addFiscalDetails(current?.[key],value)]))};
  return addition;
}
async function listDocuments(){
  const type=$('filterType').value, kind=types[type][1];
  const list=await api('list',{kind});
  if(type!==$('filterType').value)return;
  const body=$('rows');body.replaceChildren();
  for(const document of list.filter(item=>item.document_type===type)){
    const row=node('tr'),action=node('td'),state=node('td',fiscalStatus(document)+(document.historical?' · Intento anterior':''));
    row.append(node('td',document.source_number),node('td',types[document.document_type]?.[0]),state,node('td',document.consecutivo??'—'),action);
    if(document.available){
      for(const [name,label] of [['status','Consultar estado'],['pdf','PDF'],['xml','XML firmado'],['xml-respuesta','XML Hacienda']]){
        const button=node('button',label);action.append(button);
        button.onclick=()=>run(button,async()=>{
          const result=await api(name,{kind,id:document.id},name!=='status');
          if(name==='status'){
            if(!document.historical&&document.state!==result.state&&result.state==='rejected')await listDocuments();
            else state.textContent=fiscalStatus(result)+(document.historical?' · Intento anterior':'');
            renderHaciendaResponse($('notice'),result,{showStatus:true,number:document.source_number});
          }
          else {
            const url=URL.createObjectURL(result), link=node('a');
            link.href=url;link.download=[document.source_number,document.consecutivo,name==='xml-respuesta'?'hacienda':null].filter(Boolean).join('-')+(name==='pdf'?'.pdf':'.xml');
            link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
          }
        });
      }
    }
    if(document.can_replace){
      const replace=node('button',receiverMessageTypes.has(type)?'Corregir y generar nuevo mensaje':'Corregir y volver a emitir');
      action.append(replace);
      replace.onclick=()=>run(replace,async()=>{
        $('documentType').value=document.document_type;
        previousKind=kind;
        draft=null;
        $('draft').hidden=true;
        await showPage('emitir');
        $('sourceId').value=String(document.source_id);
        await loadDraft(undefined,document.id);
      });
    }
    body.append(row);
  }
  if(!body.children.length){const row=node('tr'),cell=node('td','Sin comprobantes para este tipo.');cell.colSpan=5;row.append(cell);body.append(row);}
}
async function listProfiles(){
  const kind=$('profileKind').value;
  const entityId=params.get('entity')===kind?params.get('entityId'):null;
  const [data,catalog]=await Promise.all([
    api('profiles',{kind,...(embeddedProfile?{id:entityId}:{})}),
    fiscalParties.includes(kind)?getTerritorialCatalog():null
  ]);
  if(kind!==$('profileKind').value)return;
  territorialCatalog=catalog;
  records=data;
  $('profileId').replaceChildren();
  choose($('profileId'),'','Seleccione un registro');
  for(const row of records)choose($('profileId'),row.id,row.name);
  const wanted=params.get('entityId');
  if(wanted&&params.get('entity')===kind&&records.some(r=>String(r.id)===wanted))$('profileId').value=wanted;
  else if(records.length===1)$('profileId').value=records[0].id;
  profileForm();
}
function profileForm(){
  const row=records.find(item=>String(item.id)===$('profileId').value);
  $('profileForm').hidden=!row;
  if(!row)return;
  const kind=$('profileKind').value;
  profile={...row.data};
  $('taxpayerLookup').hidden=!fiscalParties.includes(kind);
  $('lookupResult').textContent='';
  $('customerExemptions').hidden=kind!=='customer';
  if(fiscalParties.includes(kind)){
    const key=kind==='company'?'emisorLegalId':'numeroIdentificacion';
    profile[key]??=row.identification;
    profile.nombre??=row.name;
    profile.correoElectronico??=row.email?.split(/[;,]/)[0]?.trim();
  }
  renderProfileFields(row,kind);
  if(kind==='customer'){
    profile.exoneraciones=Array.isArray(profile.exoneraciones)?profile.exoneraciones.map(item=>({...item})):[];
    renderCustomerExemptions();
  }
}
function renderProfileFields(row,kind,activities=[]){
  const block=$('profileFields');
  block.replaceChildren(node('legend','Datos fiscales · '+row.name));
  block.classList.toggle('fiscal-product-fields',kind==='product');
  const identificationCodes=kind==='company'?['01','02','03','04']:Object.keys(identificationNames);
  const activityNames=Object.fromEntries(activities.map(({code,name,primary})=>[code,code+' - '+name+(primary?' (principal)':'')]));
  if(activities.length&&profile.codigoActividad&&!activityNames[profile.codigoActividad])
    activityNames[profile.codigoActividad]=profile.codigoActividad+' (guardada)';
  for(const [key,label] of masterFields[kind]){
    const saveValue=next=>next===undefined?delete profile[key]:profile[key]=next;
    if(key==='codigoCabys'){
      renderCabysField(block,profile[key],saveValue);
      continue;
    }
    let rule;
    if(kind==='tax'){
      const names=key==='codigo'?taxCodeNames:vatTariffNames;
      const entries=Object.entries(names).sort(([a],[b])=>a.localeCompare(b));
      const current=profile[key];
      if(current&&!Object.hasOwn(names,current))entries.push([current,'Valor guardado']);
      rule={enum:entries.map(([code])=>code),labels:Object.fromEntries(entries.map(([code,name])=>[code,code+' - '+name]))};
    }
    if(key==='unidadMedida'){
      const entries=[...fiscalUnits];
      const current=profile[key];
      if(current&&!entries.some(([code])=>code===current))entries.push([current,'Valor guardado']);
      rule={enum:entries.map(([code])=>code),labels:Object.fromEntries(entries.map(([code,name])=>[code,code+' - '+name]))};
    }
    if(key==='tipoIdentificacion'){
      if(profile[key]&&!identificationCodes.includes(profile[key]))identificationCodes.push(profile[key]);
      rule={enum:identificationCodes,labels:Object.fromEntries(identificationCodes.map(code=>[code,code+' - '+(identificationNames[code]??'Valor guardado')]))};
    }
    if(key==='codigoActividad'&&activities.length)rule={enum:[...new Set([...activities.map(a=>a.code),...Object.keys(activityNames)])],labels:activityNames};
    field(block,key,label,profile[key],saveValue,rule);
  }
  if(fiscalParties.includes(kind)){
    renderTerritory(block,field,territorialCatalog,{...profile.ubicacion},(prop,next)=>nested(profile,'ubicacion',prop,next));
    field(block,'ubicacion.otrasSenas','Otras señas',profile.ubicacion?.otrasSenas,next=>nested(profile,'ubicacion','otrasSenas',next));
    for(const [prop,label] of [['codigoPais','Código telefónico de país'],['numTelefono','Teléfono fiscal']])
      field(block,'telefono.'+prop,label,profile.telefono?.[prop],next=>nested(profile,'telefono',prop,next));
  }
}
function renderCustomerExemptions(){
  const list=$('exemptionRows');
  const rows=profile.exoneraciones;
  list.replaceChildren();
  $('addExemption').disabled=rows.length>=15;
  for(const [index,row] of rows.entries()){
    const block=node('fieldset');
    block.className='tax-exemption';
    block.append(node('legend',row.numeroDocumento?'Autorización '+row.numeroDocumento:'Nueva autorización'));
    function set(key,value){
      if(value===undefined)delete row[key];else row[key]=value;
    }
    function input(key,label,rule={}){
      return field(block,key,label,row[key],value=>set(key,value),rule);
    }
    const type=input('tipoDocumento','Tipo de autorización',{enum:Object.keys(exemptionTypes).sort(),labels:exemptionTypes,required:true});
    input('numeroDocumento','Número de autorización',{required:true});
    const institution=input('nombreInstitucion','Institución emisora',{enum:Object.keys(exemptionInstitutions).sort(),labels:exemptionInstitutions,required:true});
    const otherType=input('tipoDocumentoOTRO','Descripción del otro tipo');
    const otherInstitution=input('nombreInstitucionOtros','Nombre de la otra institución');
    const conditions=()=>{
      otherType.parentElement.hidden=type.value!=='99';otherType.required=type.value==='99';
      otherInstitution.parentElement.hidden=institution.value!=='99';otherInstitution.required=institution.value==='99';
    };
    type.addEventListener('input',conditions);institution.addEventListener('input',conditions);conditions();
    field(block,'fechaEmision','Emisión de la autorización (hora Costa Rica)',row.fechaEmision?.slice(0,19),
      value=>set('fechaEmision',value?(value.length===16?value+':00':value)+'-06:00':undefined),{inputType:'datetime-local',required:true});
    input('vigenciaDesde','Vigente desde',{inputType:'date'});
    input('vigenciaHasta','Vigente hasta',{inputType:'date'});
    const points=input('tarifaExonerada','Puntos de IVA exonerados',{type:'number',required:true});
    points.min='.01';points.max='99.99';points.step='.01';
    const article=input('articulo','Artículo de la norma',{type:'integer'});
    article.min='1';article.step='1';
    const inciso=input('inciso','Inciso (0 si no aplica)',{type:'integer'});
    inciso.min='0';inciso.step='1';
    const allLabel=node('label','Cubre todos los CABYS'), all=node('input');
    all.type='checkbox';all.checked=row.aplicaTodos===true;allLabel.prepend(all);block.append(allLabel);
    const cabys=field(block,'cabys','CABYS cubiertos, separados por comas',(row.cabys??[]).join(', '),
      value=>set('cabys',value?value.split(/[\s,;]+/).filter(Boolean):[]));
    const coverage=()=>{row.aplicaTodos=all.checked;cabys.parentElement.hidden=all.checked;cabys.required=!all.checked;};
    all.onchange=coverage;coverage();
    const remove=node('button','Quitar autorización');
    remove.type='button';
    remove.onclick=()=>{rows.splice(index,1);renderCustomerExemptions();};
    block.append(remove);
    list.append(block);
  }
}
function renderConnectionFeedback(tone,title,detail='',checked=false){
  $('connectionFeedback').dataset.tone=tone;
  $('connectionState').textContent=title;
  $('connectionDetail').textContent=detail;
  $('connectionDetail').hidden=!detail;
  const checkedLabel=$('connectionChecked');
  checkedLabel.hidden=!checked;
  if(checked){
    const now=new Date(), time=checkedLabel.querySelector('time');
    time.dateTime=now.toISOString();
    time.textContent=new Intl.DateTimeFormat('es-CR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Costa_Rica'}).format(now);
  }
}
async function loadConnectionCompany(){
  const button=$('checkConnection');
  button.disabled=true;
  try{
    const company=await api('company');
    $('companyName').textContent=company.name;
    if(connectionCompanyId!==company.id){
      connectionCompanyId=company.id;
      renderConnectionFeedback('idle','Pendiente de verificación');
    }
    button.disabled=false;
  }catch(error){
    connectionCompanyId=null;
    $('companyName').textContent='Sociedad no disponible';
    renderConnectionFeedback('error','No se pudo cargar la sociedad',error.message);
  }
}
async function showPage(page){
  for(const button of document.querySelectorAll('[data-page]')){
    const selected=button.dataset.page===page;
    if(selected)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
    $(button.dataset.page).hidden=!selected;
  }
  notify('');
  if(page==='emitir')await listSources();
  if(page==='documentos')await listDocuments();
  if(page==='fichas')await listProfiles();
  if(page==='conexion')await loadConnectionCompany();
}
for(const [code,[label]] of Object.entries(types)){
  choose($('documentType'),code,code+' · '+label);choose($('filterType'),code,code+' · '+label);
}
const requestedDocument=params.get('type');
if(types[requestedDocument])$('documentType').value=requestedDocument;
else $('documentType').value='01';
$('filterType').value=$('documentType').value;
if(masterFields[params.get('entity')])$('profileKind').value=params.get('entity');
for(const button of document.querySelectorAll('[data-page]'))button.onclick=()=>run(button,()=>showPage(button.dataset.page));
let previousKind=sourceKind();
$('documentType').onchange=()=>{
  const kind=sourceKind();
  if(kind!==previousKind)$('sourceId').value='';
  previousKind=kind;
  invalidate();
  draft=null;
  $('draft').hidden=true;
  run(null,listSources);
};
$('source').onchange=()=>{$('sourceId').value=$('source').value;$('draft').hidden=true;invalidate();};
$('sourceId').oninput=()=>{$('draft').hidden=true;invalidate();};
$('loadSource').onclick=()=>run($('loadSource'),()=>loadDraft());
$('prepareCreditReplacement').onclick=()=>run($('prepareCreditReplacement'),()=>{
  const rejected=draft?.issuedDocument;
  if(!rejected?.canReplace)return;
  $('documentType').value=rejected.type;
  return loadDraft(undefined,rejected.id);
});
$('applyCreditSupplement').onclick=()=>run($('applyCreditSupplement'),()=>{
  if(draft?.type!=='03'||draft.issuedDocument)return;
  let addition;
  try{addition=JSON.parse($('creditSupplementData').value);}
  catch{throw Error('Ingrese un objeto JSON válido para los datos adicionales.');}
  if(!addition||typeof addition!=='object'||Array.isArray(addition))throw Error('Ingrese un objeto JSON válido para los datos adicionales.');
  return loadDraft(addFiscalDetails(payload(),addition));
});
$('payload').oninput=invalidate;
$('payload').onchange=()=>{try{draftFields(payload());}catch{notify('Revise la estructura de los datos adicionales.',true);}};
$('saveDraft').onclick=()=>run($('saveDraft'),async()=>{
  if(!draft||draft.issuedDocument)return;
  await api('draft-save',{kind:draft.kind,type:draft.type,id:draft.id,replaceId:draft.replacement?.id,payload:payload()});
  notify('Datos fiscales guardados.');
});
$('draft').onsubmit=event=>{
  event.preventDefault();invalidate();
  if(!draft||draft.issuedDocument)return;
  run(event.submitter,async()=>{
    let values=payload();
    const snapshot=JSON.stringify(values);
    const replaceId=draft.replacement?.id;
    const result=await api('validate',{kind:draft.kind,type:draft.type,id:draft.id,replaceId,payload:values});
    if(snapshot!==JSON.stringify(payload())||draft.type!==typeOf()||draft.id!==$('sourceId').value||draft.replacement?.id!==replaceId)return;
    if(result.payload){
      values=result.payload;
      draft.lockedFields=result.lockedFields??[];
      $('payload').value=JSON.stringify(values,null,2);
      draftFields(values);
    }
    if(result.fiscalExchange){
      const changed=JSON.stringify(draft.fiscalExchange)!==JSON.stringify(result.fiscalExchange);
      draft.fiscalExchange=result.fiscalExchange;
      if(result.fiscalExchange.rate===undefined)delete values.exchangeRate;
      else values.exchangeRate=result.fiscalExchange.rate;
      $('payload').value=JSON.stringify(values,null,2);
      if(changed)draftFields(values);
    }
    $('issues').replaceChildren(...result.issues.map(issue=>node('li',issue)));
    if(result.issues.length)return;
    validation={...result,kind:draft.kind,type:draft.type,id:draft.id,replaceId,payload:values};
    $('emit').disabled=false;notify('Validación completada. Puede emitir en SANDBOX.');
  });
};
const emitDialog=$('emitDialog'), confirmEmit=$('confirmEmit'), cancelEmit=$('cancelEmit');
$('emit').onclick=()=>{
  if(!validation||busy||emitDialog.open)return;
  const {receptor,emisor}=validation.payload;
  const party=receptor?.nombre||emisor?.nombre||'';
  const newMessage=validation.replaceId&&receiverMessageTypes.has(validation.type);
  $('emitDialogTitle').textContent=newMessage?'Confirmar nuevo mensaje':validation.replaceId?'Confirmar sustitución':'Confirmar emisión';
  $('emitDialogDescription').textContent=validation.replaceId
    ?newMessage
      ?'Se enviará un mensaje con un nuevo consecutivo en SANDBOX para la misma factura del proveedor.'
      :'Se emitirá un nuevo consecutivo en SANDBOX para sustituir el comprobante '+draft.replacement.consecutivo+'.'
    :'El comprobante se enviará al entorno de pruebas de Hacienda.';
  $('emitDocumentNumber').textContent=draft.number;
  $('emitDocumentType').textContent=types[validation.type][0];
  $('emitDocumentTotal').textContent=$('sourceTotal').textContent;
  $('emitDocumentDate').textContent=draft.date?.split('-').reverse().join('/')??'';
  $('emitDocumentDateRow').hidden=!draft.date;
  $('emitDocumentPartyLabel').textContent=receptor?.nombre?'Receptor':'Proveedor original';
  $('emitDocumentParty').textContent=party;
  $('emitDocumentPartyRow').hidden=!party;
  $('emitError').hidden=true;
  $('emitError').textContent='';
  cancelEmit.textContent='Cancelar';
  confirmEmit.disabled=false;
  emitDialog.showModal();
};
emitDialog.oncancel=event=>{if(busy)event.preventDefault();};
emitDialog.onclose=()=>{
  if(!validation&&!$('emitir').hidden&&!$('draft').hidden)$('draft').querySelector('button[type="submit"]').focus();
};
confirmEmit.onclick=()=>{
  if(!validation||busy||!emitDialog.open)return;
  const input=validation;
  run(null,async()=>{
    invalidate();
    confirmEmit.disabled=true;
    cancelEmit.disabled=true;
    $('emitProgress').hidden=false;
    let result;
    try{
      result=await api('emit',input);
    }catch(error){
      $('emitError').hidden=false;
      $('emitError').textContent=error.message;
      cancelEmit.textContent='Volver al formulario';
      return;
    }finally{
      $('emitProgress').hidden=true;
      cancelEmit.disabled=false;
      if(!result)cancelEmit.focus();
    }
    removeSourceOption(input.id);
    $('sourceId').value='';
    $('draft').hidden=true;
    draft=null;
    emitDialog.close();
    $('filterType').value=input.type;await showPage('documentos');
    document.querySelector('[data-page="documentos"]').focus();
    const status=input.replaceId
      ?(receiverMessageTypes.has(input.type)?'Nuevo mensaje enviado a SANDBOX.':'Sustitución enviada a SANDBOX.')
      :'Comprobante recibido en SANDBOX.';
    notify(status+' Consecutivo '+result.consecutivo+'. Consulte el estado de Hacienda.');
  });
};
$('loadDocuments').onclick=()=>run($('loadDocuments'),listDocuments);
$('filterType').onchange=()=>run(null,listDocuments);
$('profileKind').onchange=()=>{$('profileForm').hidden=true;run(null,listProfiles);};
$('profileId').onchange=profileForm;
$('lookupHacienda').onclick=()=>run($('lookupHacienda'),async()=>{
  const kind=$('profileKind').value, id=$('profileId').value;
  const row=records.find(item=>String(item.id)===id);
  const identifier=kind==='company'?'emisorLegalId':'numeroIdentificacion';
  const selected=profile, identification=selected[identifier];
  if(!row||!identification)throw Error('Ingrese la identificación de la entidad.');
  $('lookupResult').textContent='Consultando el padrón de Hacienda…';
  try{
    const result=await api('taxpayer-lookup',{kind,id,identification});
    if(profile!==selected||profile[identifier]!==identification||$('profileKind').value!==kind||$('profileId').value!==id)return;
    if(!result){$('lookupResult').textContent='Hacienda no devolvió un contribuyente para esta identificación.';return;}
    if(result.type)profile.tipoIdentificacion=result.type;
    const activities=result.activities;
    if(!profile.codigoActividad)profile.codigoActividad=activities.find(item=>item.primary)?.code??(activities.length===1?activities[0].code:undefined);
    renderProfileFields(row,kind,activities);
    $('lookupResult').textContent=result.name+' · '+(activities.length?'Seleccione la actividad que corresponda y guarde la ficha.':'Hacienda no devolvió actividades económicas activas.');
  }catch(error){
    if(profile===selected)$('lookupResult').textContent=error.message;
  }finally{
    if(profile===selected&&$('lookupResult').textContent==='Consultando el padrón de Hacienda…')$('lookupResult').textContent='';
  }
});
$('addExemption').onclick=()=>{
  profile.exoneraciones.push({});
  renderCustomerExemptions();
  $('exemptionRows').lastElementChild?.querySelector('select')?.focus();
};
$('profileForm').onsubmit=event=>{
  event.preventDefault();run(event.submitter,async()=>{
    const id=$('profileId').value, row=records.find(item=>String(item.id)===id), data=structuredClone(profile);
    await api('profile-save',{kind:$('profileKind').value,id,data});
    if(row)row.data=data;
    notify('Ficha fiscal guardada.');
  });
};
$('checkConnection').onclick=()=>run($('checkConnection'),async()=>{
  const button=$('checkConnection');
  button.textContent='Verificando…';
  renderConnectionFeedback('loading','Verificando conexión','Consultando a FacturaenCR.');
  try{
    const result=await api('connection');
    const [tone,title,detail]=result?.active===true
      ? ['success','Conexión activa','La sociedad puede emitir comprobantes en SANDBOX.']
      : connectionMessages[result?.state]??['error','Conexión sin verificar',result?.state];
    renderConnectionFeedback(tone,title,detail,true);
  }catch(error){
    renderConnectionFeedback('error','No se pudo verificar la conexión',error.message,true);
  }finally{
    button.textContent='Verificar conexión';
  }
});
run(null,async()=>{
  await api('availability');
  $('workspace').hidden=false;
  const page=params.get('page');
  if(['documentos','fichas','conexion'].includes(page)){await showPage(page);return;}
  const requested=params.get('id');
  if(requested&&/^\d+$/.test(requested))$('sourceId').value=requested;
  await listSources();
  if($('sourceId').value)await loadDraft(undefined,types[requestedDocument]?params.get('replace')??undefined:undefined);
});

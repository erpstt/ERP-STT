const $ = id => document.getElementById(id);
const params=new URLSearchParams(location.search);
const embeddedProfile=params.get('embedded')==='1'&&params.get('page')==='fichas'&&/^\d+$/.test(params.get('entityId')??'');
if(embeddedProfile)document.body.classList.add('embedded-profile');
const masterFields={
  company:[['emisorLegalId','Cédula del emisor'],['tipoIdentificacion','Tipo de identificación'],['nombre','Razón social'],['codigoActividad','Actividad económica'],['correoElectronico','Correo fiscal'],['branchCode','Sucursal (3 dígitos)'],['terminalCode','Terminal (5 dígitos)']],
  customer:[['tipoIdentificacion','Tipo de identificación'],['numeroIdentificacion','Número de identificación'],['nombre','Nombre fiscal'],['codigoActividad','Actividad económica'],['correoElectronico','Correo fiscal'],['otrasSenasExtranjero','Dirección en el exterior']],
  supplier:[['tipoIdentificacion','Tipo de identificación'],['numeroIdentificacion','Número de identificación'],['nombre','Nombre fiscal'],['codigoActividad','Actividad económica'],['correoElectronico','Correo fiscal'],['otrasSenasExtranjero','Dirección en el exterior']],
  product:[['codigoCabys','Código CABYS (13 dígitos)'],['unidadMedida','Unidad de medida de Hacienda']],
  tax:[['codigo','Código de impuesto de Hacienda'],['codigoTarifa','Código de tarifa IVA']]
};
const types={
  '01':['Factura electrónica','sale'],'02':['Nota de débito','debit'],'03':['Nota de crédito','credit'],
  '04':['Tiquete electrónico','sale'],'05':['Mensaje receptor – Aceptación','purchase'],
  '06':['Mensaje receptor – Aceptación parcial','purchase'],'07':['Mensaje receptor – Rechazo','purchase'],
  '08':['Factura electrónica de compra','purchase'],'09':['Factura electrónica de exportación','sale'],
  '10':['Recibo electrónico de pago','payment']
};
const states={sending:'Enviando',unknown:'Envío sin confirmar',queued:'En cola',signing:'Firmando',sent:'Enviado a Hacienda',polling:'Esperando a Hacienda',pending:'Pendiente',accepted:'Aceptado por Hacienda',rejected:'Rechazado por Hacienda',error:'Error del proveedor'};
let validation=null, records=[], profile={}, draft=null, busy=false;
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
    for(const code of rule.enum)choose(input,String(code),String(code));
  }else{
    input=node('input');
    input.type=['integer','number'].includes(rule.type)?'number':'text';
    if(input.type==='number')input.step='any';
  }
  input.value=value??'';
  input.name=name;
  const wrapper=node('label',label);
  wrapper.append(input);container.append(wrapper);
  input.addEventListener('input',()=>change(input.value===''?undefined:input.type==='number'?Number(input.value):input.value));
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
  }catch{notify('Corrija los campos adicionales para continuar.',true);}
}
function draftFields(value){
  const block=$('documentFields');
  block.replaceChildren(node('legend','Datos del comprobante'));
  const labels={
    condicionVenta:'Condición de venta',condicionVentaOtros:'Otra condición de venta',plazoCredito:'Plazo de crédito en días',
    exchangeRate:'Tipo de cambio a CRC',codigoActividadReceptor:'Actividad económica del receptor',
    claveOriginal:'Clave original del proveedor',fechaEmisionDoc:'Fecha y hora del documento original',
    detalleMensaje:'Motivo de la respuesta',condicionImpuesto:'Condición del impuesto',montoTotalImpuesto:'Impuesto original',
    montoTotalImpuestoAcreditar:'IVA acreditable',montoTotalImpuestoAplicarGastoCosto:'IVA aplicado a gasto o costo',
    montoTotalDeGastoAplicable:'Gasto aplicable',observaciones:'Observaciones'
  };
  for(const [name,label] of Object.entries(labels)){
    if(!draft.fields[name])continue;
    field(block,name,label,value[name],next=>fieldChange(p=>next===undefined?delete p[name]:p[name]=next),draft.fields[name]);
  }
  if(draft.fields.medioPago){
    const list=['01','02','03','04','05','06','07','99'];
    const current=value.medioPago?.[0];
    const select=field(block,'paymentMethod','Medio de pago (01 efectivo, 02 tarjeta, 04 transferencia, 06 SINPE)',typeof current==='string'?current:current?.tipo,next=>fieldChange(p=>next?p.medioPago=[next]:delete p.medioPago),{enum:list});
    select.title='Para pagos mixtos o código 99, complete el detalle en campos adicionales.';
  }
  const partyName=value.emisor?'emisor':draft.fields.receptor?'receptor':null;
  if(partyName)for(const [key,label] of masterFields.customer.slice(0,5)){
    field(block,partyName+'.'+key,label+' · '+(partyName==='emisor'?'Proveedor original':'Receptor'),value[partyName]?.[key],next=>fieldChange(p=>nested(p,partyName,key,next)));
  }
  if(['02','03','08','10'].includes(typeOf())){
    const labels={tipoDocumento:'Tipo del comprobante original',numero:'Clave o número del comprobante original',fechaEmision:'Fecha y hora del original',codigo:'Código de referencia',razon:'Razón de referencia'};
    for(const [key,label] of Object.entries(labels))field(block,'reference.'+key,label,value.referencia?.[0]?.[key],next=>fieldChange(p=>{
      p.referencia??=[{}];p.referencia[0]??={};if(next===undefined)delete p.referencia[0][key];else p.referencia[0][key]=next;
    }));
  }
  if(typeOf()!=='10'&&Array.isArray(value.detalle))value.detalle.forEach((line,index)=>{
    const lineBlock=node('fieldset');
    lineBlock.append(node('legend','Línea '+(index+1)+' · '+line.detalle));
    const lineLabels={codigoCabys:'CABYS',unidadMedida:'Unidad de medida',...(typeOf()==='09'?{partidaArancelaria:'Partida arancelaria'}:{})};
    for(const [key,label] of Object.entries(lineLabels))
      field(lineBlock,key,label,line[key],next=>fieldChange(p=>next===undefined?delete p.detalle[index][key]:p.detalle[index][key]=next));
    for(const [key,label] of Object.entries({codigo:'Código de impuesto',codigoTarifa:'Código de tarifa IVA',tarifa:'Tarifa',monto:'Importe del impuesto'}))
      field(lineBlock,key,label,line.impuesto?.[0]?.[key],next=>fieldChange(p=>{
        const target=p.detalle[index];target.impuesto??=[{}];
        if(next===undefined)delete target.impuesto[0][key];else target.impuesto[0][key]=next;
      }),{type:['tarifa','monto'].includes(key)?'number':'string'});
    block.append(lineBlock);
  });
}
async function listSources(){
  invalidate();draft=null;$('draft').hidden=true;
  const kind=sourceKind();
  const values=await api('sources',{kind});
  if(kind!==sourceKind())return;
  $('source').replaceChildren();
  choose($('source'),'','Seleccione una transacción');
  for(const row of values)choose($('source'),row.id,row.number+' · '+row.date);
  if(values.some(row=>String(row.id)===$('sourceId').value))$('source').value=$('sourceId').value;
}
async function loadDraft(){
  const kind=sourceKind(),type=typeOf(),id=$('sourceId').value;
  invalidate();$('draft').hidden=true;
  const result=await api('preview',{kind,type,id});
  if(kind!==sourceKind()||type!==typeOf()||id!==$('sourceId').value)return;
  draft={...result,kind,type,id};
  $('sourceTitle').textContent=result.number+' · '+result.currency+' '+Number(result.total).toLocaleString('es-CR',{minimumFractionDigits:2});
  $('payload').value=JSON.stringify(result.payload,null,2);
  $('issues').replaceChildren();
  draftFields(result.payload);
  $('draft').hidden=false;
}
async function listDocuments(){
  const type=$('filterType').value, kind=types[type][1];
  const list=await api('list',{kind});
  if(type!==$('filterType').value)return;
  const body=$('rows');body.replaceChildren();
  for(const document of list.filter(item=>item.document_type===type)){
    const row=node('tr'),action=node('td'),state=node('td',states[document.state]??document.state);
    row.append(node('td',document.source_number),node('td',types[document.document_type]?.[0]),state,node('td',document.consecutivo??'—'),action);
    if(document.available){
      for(const [name,label] of [['status','Consultar estado'],['pdf','PDF'],['xml','XML firmado'],['xml-respuesta','XML Hacienda']]){
        const button=node('button',label);action.append(button);
        button.onclick=()=>run(button,async()=>{
          const result=await api(name,{kind,id:document.id},name!=='status');
          if(name==='status'){state.textContent=states[result.state]??result.state;notify(result.haciendaMessage||state.textContent);}
          else {
            const url=URL.createObjectURL(result), link=node('a');
            link.href=url;link.download=document.source_number+(name==='xml-respuesta'?'-hacienda':'')+(name==='pdf'?'.pdf':'.xml');
            link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
          }
        });
      }
    }
    body.append(row);
  }
  if(!body.children.length){const row=node('tr'),cell=node('td','Sin comprobantes para este tipo.');cell.colSpan=5;row.append(cell);body.append(row);}
}
async function listProfiles(){
  const kind=$('profileKind').value;
  const entityId=params.get('entity')===kind?params.get('entityId'):null;
  const data=await api('profiles',{kind,...(embeddedProfile?{id:entityId}:{})});
  if(kind!==$('profileKind').value)return;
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
  if(['company','customer','supplier'].includes(kind)){
    const key=kind==='company'?'emisorLegalId':'numeroIdentificacion';
    profile[key]??=row.identification;
    profile.nombre??=row.name;
    profile.correoElectronico??=row.email?.split(/[;,]/)[0]?.trim();
  }
  const block=$('profileFields');
  block.replaceChildren(node('legend','Datos fiscales · '+row.name));
  for(const [key,label] of masterFields[kind])field(block,key,label,profile[key],next=>next===undefined?delete profile[key]:profile[key]=next,
    key==='tipoIdentificacion'?{enum:['01','02','03','04','05','06']}:undefined);
  if(['company','customer','supplier'].includes(kind)){
    for(const [prop,label] of [['provincia','Provincia'],['canton','Cantón'],['distrito','Distrito'],['barrio','Barrio'],['otrasSenas','Otras señas']])
      field(block,'ubicacion.'+prop,label,profile.ubicacion?.[prop],next=>nested(profile,'ubicacion',prop,next));
    for(const [prop,label] of [['codigoPais','Código telefónico de país'],['numTelefono','Teléfono fiscal']])
      field(block,'telefono.'+prop,label,profile.telefono?.[prop],next=>nested(profile,'telefono',prop,next));
  }
}
async function showPage(page){
  for(const button of document.querySelectorAll('[data-page]')){
    const selected=button.dataset.page===page;
    if(selected)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
    $(button.dataset.page).hidden=!selected;
  }
  notify('');
  if(page==='documentos')await listDocuments();
  if(page==='fichas')await listProfiles();
  if(page==='conexion')$('companyName').textContent=(await api('company')).name;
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
  $('draft').hidden=true;
  run(null,listSources);
};
$('source').onchange=()=>{$('sourceId').value=$('source').value;$('draft').hidden=true;invalidate();};
$('sourceId').oninput=()=>{$('draft').hidden=true;invalidate();};
$('loadSource').onclick=()=>run($('loadSource'),loadDraft);
$('payload').oninput=invalidate;
$('payload').onchange=()=>{try{draftFields(payload());}catch{notify('Revise la estructura de los datos adicionales.',true);}};
$('saveDraft').onclick=()=>run($('saveDraft'),async()=>{await api('draft-save',{kind:draft.kind,type:draft.type,id:draft.id,payload:payload()});notify('Datos fiscales guardados.');});
$('draft').onsubmit=event=>{
  event.preventDefault();invalidate();
  run(event.submitter,async()=>{
    const values=payload(),snapshot=JSON.stringify(values);
    const result=await api('validate',{kind:draft.kind,type:draft.type,id:draft.id,payload:values});
    $('issues').replaceChildren(...result.issues.map(issue=>node('li',issue)));
    if(result.issues.length)return;
    if(snapshot!==JSON.stringify(payload())||draft.type!==typeOf()||draft.id!==$('sourceId').value)return;
    validation={...result,kind:draft.kind,type:draft.type,id:draft.id,payload:values};
    $('emit').disabled=false;notify('Validación completada. Puede emitir en SANDBOX.');
  });
};
$('emit').onclick=()=>{
  if(!validation||!confirm('¿Enviar este comprobante a Hacienda en SANDBOX?'))return;
  const input=validation;
  run($('emit'),async()=>{
    invalidate();
    const result=await api('emit',input);
    $('filterType').value=input.type;await showPage('documentos');
    notify('Comprobante recibido en SANDBOX. Consecutivo '+result.consecutivo+'. Consulte el estado de Hacienda.');
  });
};
$('loadDocuments').onclick=()=>run($('loadDocuments'),listDocuments);
$('filterType').onchange=()=>run(null,listDocuments);
$('profileKind').onchange=()=>{$('profileForm').hidden=true;run(null,listProfiles);};
$('profileId').onchange=profileForm;
$('profileForm').onsubmit=event=>{
  event.preventDefault();run(event.submitter,async()=>{await api('profile-save',{kind:$('profileKind').value,id:$('profileId').value,data:profile});notify('Ficha fiscal guardada.');});
};
$('checkConnection').onclick=()=>run($('checkConnection'),async()=>{
  $('connectionState').textContent='Verificando…';
  try{$('connectionState').textContent=(await api('connection')).state;}
  catch(error){$('connectionState').textContent='No se pudo verificar la conexión.';throw error;}
});
run(null,async()=>{
  await api('availability');
  $('workspace').hidden=false;
  const page=params.get('page');
  if(['documentos','fichas','conexion'].includes(page)){await showPage(page);return;}
  const requested=params.get('id');
  if(requested&&/^\d+$/.test(requested))$('sourceId').value=requested;
  await listSources();
  if($('sourceId').value)await loadDraft();
});

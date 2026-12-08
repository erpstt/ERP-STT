export const fiscalTypes={
  '01':'Factura electrónica','02':'Nota de débito','03':'Nota de crédito','04':'Tiquete electrónico',
  '05':'Mensaje receptor · Aceptación','06':'Mensaje receptor · Aceptación parcial','07':'Mensaje receptor · Rechazo',
  '08':'Factura electrónica de compra','09':'Factura electrónica de exportación','10':'Recibo electrónico de pago'
};

export async function requestFiscal(action,data,{binary=false,signal}={}){
  const token=localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token');
  const device=localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token');
  if(!token)throw Error('Inicie sesión en Gentia.');
  const response=await fetch('/api/electronic-invoicing/'+action,{
    method:'POST',signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(device?{'X-Device-Token':device}:{})},
    body:JSON.stringify(data)
  });
  if(binary&&response.ok)return response.blob();
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw Error(body?.error?.message||(binary?'No se pudo abrir el archivo electrónico.':'No se pudo consultar el estado de Hacienda.'));
  return body;
}

export function fiscalStatus(document){
  const hacienda=String(document.haciendaStatus??'').trim().toLowerCase();
  if(['aceptado','accepted'].includes(hacienda)||document.state==='accepted')return 'Aceptado por Hacienda';
  if(['rechazado','rejected'].includes(hacienda)||document.state==='rejected')return 'Rechazado por Hacienda';
  if(['procesando','processing','recibido','received'].includes(hacienda))return 'En revisión por Hacienda';
  return {
    sending:'Enviando a FacturaenCR',unknown:'Envío sin confirmar',queued:'En cola en FacturaenCR',
    signing:'En firma',sent:'Enviado a Hacienda',polling:'Esperando respuesta de Hacienda',
    pending:'Pendiente de envío',error:'Error del proveedor',received:'Recibido por Hacienda',processing:'En revisión por Hacienda'
  }[document.state]??'Estado pendiente de confirmación';
}

const xmlCharacters={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const diagnosticHelp={
  '-17':{
    title:'Identificación del receptor',
    message:'Hacienda reportó una diferencia entre la identificación del receptor y la del comprobante original.',
    action:'Compara el tipo y número de identificación en los XML firmados de ambos comprobantes.'
  },
  '-37':{
    title:'Domicilio fiscal del emisor',
    message:'La provincia, el cantón y el distrito informados difieren de los registrados en Hacienda.',
    action:'Revisa estos campos en Fichas fiscales → Sociedad emisora y compáralos con el domicilio fiscal inscrito.'
  }
};
function cleanHaciendaText(value){
  let content=typeof value==='string'?value:'';
  for(let pass=0;pass<2;pass++){
    content=content.replace(/&(amp|lt|gt|quot|apos|#(x[0-9a-f]+|\d+));/gi,(entity,name,numeric)=>{
      if(!numeric)return xmlCharacters[name.toLowerCase()];
      const hex=numeric[0].toLowerCase()==='x';
      const codePoint=Number.parseInt(hex?numeric.slice(1):numeric,hex?16:10);
      return codePoint>0&&codePoint<=0x10ffff?String.fromCodePoint(codePoint):entity;
    });
  }
  return content.replace(/\r\n?/g,'\n').trim();
}
export function haciendaDiagnostics(response){
  const rejected=fiscalStatus(response)==='Rechazado por Hacienda';
  const message=cleanHaciendaText(response.haciendaMessage);
  const fromMessage=message.split('\n').flatMap(line=>{
    const parsed=/^\s*(-?\d{1,6})\s*,\s*(.+?)\s*,\s*(\d+)\s*,\s*(\d+)\s*$/.exec(line);
    if(!parsed)return [];
    const [,codigo,text,row,column]=parsed;
    return [{codigo,mensajeHacienda:text.replace(/^"+|"+$/g,''),row:Number(row),column:Number(column)}];
  });
  const structured=Array.isArray(response.rechazo?.codigos)?response.rechazo.codigos.filter(item=>/^-?\d{1,6}$/.test(String(item?.codigo??''))):[];
  const structuredCodes=new Set(structured.map(item=>String(item.codigo)));
  const diagnostics=[...structured,...fromMessage.filter(item=>!structuredCodes.has(item.codigo))].map(item=>{
    const code=String(item.codigo);
    const known=diagnosticHelp[code];
    return {code,title:known?.title??'Validación de Hacienda',
      message:known?.message??(cleanHaciendaText(item.explicacion)||cleanHaciendaText(item.mensajeHacienda)),
      action:known?.action??cleanHaciendaText(item.comoArreglarlo),
      warning:!rejected||code==='-37'||item.bloqueaPorSiSolo===false,row:item.row,column:item.column};
  }).sort((left,right)=>Number(left.warning)-Number(right.warning));
  return {rejected,message,diagnostics};
}
export function renderHaciendaResponse(target,response,{showStatus=false,number=''}={}){
  const {rejected,message,diagnostics}=haciendaDiagnostics(response);
  const make=(tag,text,className)=>{
    const element=document.createElement(tag);
    if(className)element.className=className;
    if(text)element.textContent=text;
    return element;
  };
  target.replaceChildren();
  target.toggleAttribute('data-error',rejected);
  target.hidden=!showStatus&&!rejected&&!message&&!diagnostics.length;
  if(showStatus)target.append(make('strong',[fiscalStatus(response),number].filter(Boolean).join(' · '),'fiscal-response-heading'));
  if(!diagnostics.length){
    if(message||rejected)target.append(make('p',message||'Consulta la respuesta oficial de Hacienda para ver el detalle.','fiscal-response-message'));
    return;
  }
  const list=make('ul',null,'fiscal-response-codes');
  for(const diagnostic of diagnostics){
    const entry=make('li',null,'fiscal-response-code');
    entry.dataset.tone=diagnostic.warning?'warning':'error';
    entry.append(make('span',(diagnostic.warning?'Aviso':'Motivo del rechazo')+' '+diagnostic.code,'fiscal-response-label'));
    entry.append(make('strong',diagnostic.title));
    if(diagnostic.message)entry.append(make('p',diagnostic.message));
    if(diagnostic.row>0)entry.append(make('small','Fila '+diagnostic.row+(diagnostic.column>0?' · Columna '+diagnostic.column:'')));
    if(diagnostic.action)entry.append(make('p',diagnostic.action,'fiscal-response-action'));
    list.append(entry);
  }
  target.append(list);
}

export function salesFiscalCatalogRows(rows,primaryKey,documents){
  const bySource=new Map((documents??[]).map(document=>[String(document.sourceId),document]));
  return rows.map(row=>{
    const document=bySource.get(String(row[primaryKey]));
    const label=documents===null?'Estado no disponible'
      :document?fiscalStatus(document)
      :row.voided_at||row.is_opening_balance?'No aplica':'Sin emitir';
    return {...row,fiscal_number:document?.consecutivo??null,hacienda_label:label,
      _haciendaState:document?.state??''};
  });
}

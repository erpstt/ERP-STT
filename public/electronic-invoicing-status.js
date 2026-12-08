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

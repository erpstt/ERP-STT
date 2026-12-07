export const fiscalTypes={
  '01':'Factura electrónica','02':'Nota de débito','03':'Nota de crédito','04':'Tiquete electrónico',
  '05':'Mensaje receptor · Aceptación','06':'Mensaje receptor · Aceptación parcial','07':'Mensaje receptor · Rechazo',
  '08':'Factura electrónica de compra','09':'Factura electrónica de exportación','10':'Recibo electrónico de pago'
};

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

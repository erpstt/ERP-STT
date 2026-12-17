import {lookupCrTaxpayer,normalizeCrIdentification} from './cr-taxpayer.service.js';

// Hacienda v4.4, Anexo 1, notas 9 y 10; actualización del 22/04/2026.
// https://www.hacienda.go.cr/docs/ANEXOS_Y_ESTRUCTURAS_V4.4.pdf#page=73
export const purchaseReferenceCodes:Readonly<Record<string,string>>={
  '01':'Anula documento de referencia','02':'Corrige monto','04':'Referencia a otro documento',
  '05':'Sustituye comprobante provisional por contingencia','06':'Devolución de mercancía',
  '07':'Sustituye comprobante electrónico','08':'Factura endosada','09':'Nota de crédito financiera',
  '10':'Nota de débito financiera','11':'Proveedor no domiciliado',
  '12':'Nota de crédito financiera por exoneración posterior a la facturación',
  '13':'Anula documento de referencia por error material','14':'Corrige monto por error material',
  '15':'Sustituye comprobante electrónico por error material','16':'Sustituye comprobante electrónico rechazado',
  '99':'Otro motivo'
};
export const purchaseReferenceDocuments:Readonly<Record<string,string>>={
  '01':'Factura electrónica','02':'Nota de débito electrónica','03':'Nota de crédito electrónica',
  '04':'Tiquete electrónico','05':'Nota de despacho','06':'Contrato','07':'Procedimiento',
  '08':'Comprobante emitido en contingencia','10':'Comprobante electrónico rechazado por Hacienda',
  '11':'Sustituye factura rechazada por el receptor','12':'Sustituye factura de exportación',
  '13':'Facturación mes vencido','14':'Comprobante aportado por contribuyente de Régimen Especial',
  '15':'Sustituye una factura electrónica de compra','16':'Comprobante de proveedor no domiciliado',
  '17':'Nota de crédito a factura electrónica de compra','18':'Nota de débito a factura electrónica de compra',
  '19':'Factura electrónica de exportación','20':'Recibo electrónico de pago','99':'Otro documento'
};
type Data=Record<string,any>;
export async function enrichPurchaseSource(source:Data):Promise<string[]> {
  const notices:string[]=[],defaults=source.purchaseDefaults??{};
  const party=source.party??={};
  if(party.tipoIdentificacion==='05'&&!party.otrasSenasExtranjero&&defaults.party?.ubicacion?.otrasSenas)
    party.otrasSenasExtranjero=defaults.party.ubicacion.otrasSenas;
  for(const group of ['ubicacion','telefono']){
    if(party.tipoIdentificacion==='05')continue;
    const value={...defaults.party?.[group],...party[group]};
    if(Object.keys(value).length)party[group]=value;
  }
  const identification=normalizeCrIdentification(party.numeroIdentificacion);
  if(!['05','06'].includes(party.tipoIdentificacion)&&/^(?:\d{9,12}|(?=.*\d)[A-Z\d]{10})$/.test(identification)&&
    (!party.tipoIdentificacion||!party.codigoActividad||!defaults.hasFiscalName)){
    try{
      const taxpayer=await lookupCrTaxpayer(identification);
      if(taxpayer){
        if(!party.tipoIdentificacion&&taxpayer.type)party.tipoIdentificacion=taxpayer.type;
        if(!defaults.hasFiscalName&&taxpayer.name)party.nombre=taxpayer.name;
        const primary=taxpayer.activities.filter(a=>a.primary);
        const activity=primary.length===1?primary[0]:taxpayer.activities.length===1?taxpayer.activities[0]:undefined;
        if(!party.codigoActividad&&activity)party.codigoActividad=activity.code;
        if(!party.codigoActividad)notices.push('Seleccione la actividad económica del proveedor: Hacienda no devuelve una actividad única.');
      }else notices.push('Hacienda no devolvió datos para el proveedor. Revise su ficha fiscal.');
    }catch{notices.push('No se pudo consultar Hacienda. Se conservaron los datos registrados del proveedor.');}
  }
  if(party.tipoIdentificacion!=='05'&&party.ubicacion&&['provincia','canton','distrito'].some(key=>!party.ubicacion[key]))
    notices.push('La dirección del proveedor no tiene provincia, cantón y distrito completos. Confírmelos en Dirección y teléfono fiscales.');
  return notices;
}

// Fill absent draft fields without replacing the user's fiscal choices or CABYS.
export function fillPurchaseDraft(payload:Data,base:Data,preview:boolean) {
  if(preview){
    payload.receptor={...base.receptor,...payload.receptor};
    for(const group of ['ubicacion','telefono']){
      const value={...base.receptor?.[group],...payload.receptor[group]};
      if(Object.keys(value).length)payload.receptor[group]=value;
    }
  }
  if(Array.isArray(payload.detalle)&&Array.isArray(base.detalle))payload.detalle.forEach((line:Data,index:number)=>{
    const original=base.detalle[index];
    if(line&&original&&line.detalle===original.detalle&&line.cantidad===original.cantidad&&line.precioUnitario===original.precioUnitario&&
      !line.unidadMedida)line.unidadMedida=original.unidadMedida;
  });
  if(Array.isArray(payload.referencia))for(const reference of payload.referencia){
    if(reference&&Object.hasOwn(purchaseReferenceCodes,reference.codigo)&&!String(reference.razon??'').trim())
      reference.razon=reference.codigo==='99'?reference.codigoReferenciaOTRO:purchaseReferenceCodes[reference.codigo];
  }
}

export function purchaseReferenceIssues(payload:Data):string[]{
  const issues:string[]=[];
  for(const [index,ref] of (Array.isArray(payload.referencia)?payload.referencia:[]).entries()){
    if(!ref||!Object.hasOwn(purchaseReferenceDocuments,ref.tipoDocumento))issues.push(`Referencia ${index+1}: seleccione un tipo de documento válido del catálogo de Hacienda.`);
    if(!ref||!Object.hasOwn(purchaseReferenceCodes,ref.codigo))issues.push(`Referencia ${index+1}: seleccione un motivo válido del catálogo de Hacienda.`);
    if(ref?.tipoDocumento==='99'&&String(ref.tipoDocRefOTRO??'').trim().length<5)issues.push(`Referencia ${index+1}: describa el otro documento con al menos cinco caracteres.`);
    if(ref?.codigo==='99'&&String(ref.codigoReferenciaOTRO??'').trim().length<5)issues.push(`Referencia ${index+1}: describa el otro motivo con al menos cinco caracteres.`);
  }
  return issues;
}

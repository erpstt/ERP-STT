import{assertSalesInvoiceAccess,salesInvoiceRpc}from'./sales-invoice-security.service.js';
import {invalidateSalesCatalogCache} from './sales-catalogs.module.js';

export async function saveSalesInvoice(
  authorization:string,
  payload:Record<string,unknown>,
  id:number|null=null
){
  const result=await salesInvoiceRpc(
    authorization,
    'save_sales_invoice',
    {payload,target_invoice_id:id},
    id===null?'create':'edit'
  );
  invalidateSalesCatalogCache('invoices');
  return result;
}

export async function setSalesInvoicePdfLineUnification(
  authorization:string,
  invoiceId:number,
  unifyLinesPdf:unknown,
  descriptionValue:unknown
){
  await assertSalesInvoiceAccess(authorization,'edit');
  if(!Number.isSafeInteger(invoiceId)||invoiceId<=0)throw Error('Factura de venta inválida.');
  if(typeof unifyLinesPdf!=='boolean')throw Error('Indique si desea unificar las líneas en el PDF.');
  const description=String(descriptionValue??'').trim();
  if(unifyLinesPdf&&!description)throw Error('Ingrese la descripción que aparecerá en las líneas del PDF unificado.');
  if(description.length>500)throw Error('La descripción del PDF no puede superar 500 caracteres.');
  const result=await salesInvoiceRpc(
    authorization,
    'set_sales_invoice_pdf_presentation',
    {p_invoice_id:invoiceId,p_unify:unifyLinesPdf,p_description:description||'Bienes y servicios según detalle de la factura'},
    'edit'
  );
  invalidateSalesCatalogCache('invoices');
  return result;
}

export async function voidSalesInvoice(authorization:string,invoiceId:number,input:Record<string,unknown>){
 if(!Number.isSafeInteger(invoiceId)||invoiceId<=0||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.trim().length>1000||Object.keys(input).some(key=>!['reason','support','supports'].includes(key)))throw Object.assign(new Error('Indique un motivo de anulacion de 10 a 1000 caracteres.'),{status:400});
 const files=input.supports??(input.support!==undefined?[input.support]:[]);
 if(!Array.isArray(files)||files.length>3||(input.support!==undefined&&input.supports!==undefined))throw Object.assign(new Error('Puede adjuntar hasta tres archivos.'),{status:400});
 for(const value of files){
  const support=value as Record<string,unknown>;
  if(!support||typeof support!=='object'||Array.isArray(support)||support.support_type!=='Archivo'||typeof support.file_name!=='string'||!support.file_name.trim()||support.file_name.length>250||typeof support.mime_type!=='string'||!/^(application\/(pdf|octet-stream|zip|vnd\.[a-zA-Z0-9.+-]+)|image\/(png|jpeg|webp)|text\/plain)$/.test(support.mime_type)||!Number.isSafeInteger(support.file_size)||Number(support.file_size)<=0||Number(support.file_size)>5242880||typeof support.file_data!=='string'||support.file_data.length>7000000||!support.file_data.startsWith('data:'+support.mime_type+';base64,'))throw Object.assign(new Error('El respaldo debe ser un archivo permitido de hasta 5 MB.'),{status:400});
 }
 const result=await salesInvoiceRpc(authorization,'void_sales_invoice',{p_invoice_id:invoiceId,p_reason:input.reason.trim(),...(files.length?{p_support:files}:{})},'edit');
 invalidateSalesCatalogCache('invoices');return result;
}

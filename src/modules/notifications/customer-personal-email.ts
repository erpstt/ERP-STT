import {customerMailRecipients} from './customer-mail-recipients.js';
import {validateNewJournalSupport} from '../../core/security/support-payload-validation.js';
import {statementReplyConnection} from './statement-replies.js';
import {rpc,smtpStatus} from './email-notification.service.js';
import {requireCustomerStatementAccess,statementRpc} from './statement-access.service.js';
type Data=Record<string,unknown>;
export type CustomerEmailFile={name:string;mime:string;size:number;inline:boolean;data:string};
const mimes:Record<string,string>={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',txt:'text/plain',csv:'text/csv'};
function fail(message:string):never{throw Object.assign(Error(message),{status:400});}
export function validateCustomerEmailFiles(input:unknown):CustomerEmailFile[]{
 if(input===undefined)return[];if(!Array.isArray(input)||input.length>6)fail('Puede adjuntar hasta seis archivos.');
 let total=0,images=0;
 return input.map(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('Archivo inválido.');const file=raw as Data;
  const name=String(file.name??''),extension=name.split('.').pop()?.toLowerCase()??'',mime=Object.hasOwn(mimes,extension)?mimes[extension]:undefined;
  if(!mime)fail('Adjunte PDF, documentos Word o Excel, TXT, CSV o imágenes PNG, JPG, GIF y WEBP.');
  const inline=file.inline===true;if(inline&&(!mime.startsWith('image/')||++images>3))fail('Puede incluir hasta tres imágenes dentro del mensaje.');
  const validated=validateNewJournalSupport({support_type:'Archivo',display_name:name,file_name:name,mime_type:mime,file_size:file.size,file_data:file.data});
  if(validated.support_type!=='Archivo')fail('Archivo inválido.');
  const bytes=Buffer.from(validated.file_data.slice(validated.file_data.indexOf(',')+1),'base64');total+=bytes.length;
  if(total>10*1024*1024)fail('El total de adjuntos e imágenes no puede superar 10 MB.');
  if(['docx','xlsx'].includes(extension)&&!bytes.subarray(0,4).equals(Buffer.from([80,75,3,4])))fail('Documento de Office inválido.');
  if(['doc','xls'].includes(extension)&&!bytes.subarray(0,8).equals(Buffer.from([208,207,17,224,161,177,26,225])))fail('Documento de Office inválido.');
  if(['txt','csv'].includes(extension)&&bytes.includes(0))fail('El archivo de texto contiene datos binarios.');
  return{name:validated.file_name,mime,size:bytes.length,inline,data:validated.file_data};
 });
}
export async function enqueueCustomerEmail(auth:string,customer:number,input:Data){
 await requireCustomerStatementAccess(auth,'send');
 if(!Number.isSafeInteger(customer)||customer<=0)fail('Cliente inválido.');
 if(!smtpStatus().enabled)throw Object.assign(Error('El envío de correo no está disponible.'),{status:503});
 const subject=String(input.subject??'').trim(),body=String(input.body??'').trim(),request=String(input.requestId??'');
 if(subject.length<3||subject.length>200||/[\r\n\x00]/.test(subject)||body.length<2||body.length>20000||body.includes('\0'))fail('Escriba un asunto de 3 a 200 caracteres y un mensaje de 2 a 20000 caracteres.');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request))fail('Identificador de envío inválido.');
 // Authorize the actual customer/subsidiary before decoding potentially large uploads.
 await statementRpc(auth,'statement_communication_access',{p_customer:customer,p_sid:input.subsidiaryId||null});
 const files=validateCustomerEmailFiles(input.files);
 return statementRpc(auth,'customer_email_enqueue',{p_customer:customer,p_subject:subject,p_body:body,p_files:files,p_request:request,p_sid:input.subsidiaryId||null});
}
export async function customerEmailFile(auth:string,customer:number,input:Data){
 await requireCustomerStatementAccess(auth,'get');const id=String(input.communicationId??''),index=Number(input.index);
 if(!Number.isSafeInteger(customer)||customer<=0||!Number.isInteger(index)||index<0||index>5||!/^[0-9a-f-]{36}$/i.test(id))fail('Archivo inválido.');
 const file=await statementRpc(auth,'customer_email_file',{p_customer:customer,p_communication:id,p_index:index,p_sid:input.subsidiaryId||null});
 return validateCustomerEmailFiles([file])[0];
}
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export async function deliverCustomerEmail(job:Data,send:(message:Data)=>Promise<{accepted?:unknown[];messageId?:string}>,finish:(status:string,message:string|null,error:string|null)=>Promise<unknown>){
 let recipients:string[],cc:string[],expected:number,files:CustomerEmailFile[],subject:string,body:string;
 try{({to:recipients,cc,total:expected}=customerMailRecipients(job.destinatario,job.payload as Data));files=validateCustomerEmailFiles(job.files);const payload=job.payload as Data;subject=String(payload.sent_subject??'').trim();body=String(payload.sent_body??'').trim();if(subject.length<3||subject.length>200||/[\r\n\x00]/.test(subject)||body.length<2||body.length>20000)throw Error();}catch{await finish('ERROR',null,'No fue posible preparar el correo. Revise el destinatario, mensaje y archivos.');return;}
 const attachments=files.map((file,index)=>({filename:file.name,content:Buffer.from(file.data.slice(file.data.indexOf(',')+1),'base64'),contentType:file.mime,contentDisposition:file.inline?'inline':'attachment',...(file.inline?{cid:`customer-${job.id}-${index}@gentia.local`}:{})}));
 const images=files.map((file,index)=>file.inline?`<p><img src="cid:customer-${esc(job.id)}-${index}@gentia.local" alt="${esc(file.name)}" style="max-width:100%;height:auto;border-radius:8px"></p>`:'').join('');
 const html=`<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#173e67"><main style="max-width:680px;margin:24px auto;background:white;border:1px solid #dbe5f0;border-radius:12px;padding:28px"><p style="color:#527496;font-weight:bold;letter-spacing:2px">GENTIA</p><h1 style="font-size:23px">${esc(subject)}</h1><div style="white-space:pre-wrap;line-height:1.8">${esc(body)}</div>${images}</main></body></html>`;
 let result;try{result=await send({from:process.env.SMTP_FROM,...(statementReplyConnection().enabled?{replyTo:statementReplyConnection().mailbox!}:{}),to:recipients.length===1?recipients[0]:recipients,...(cc.length?{cc:cc.length===1?cc[0]:cc}:{}),subject,text:body,html,attachments,disableFileAccess:true,disableUrlAccess:true});}
 catch(cause){const error=cause as{responseCode?:number;command?:string};const rejected=!!error.responseCode||['CONN','AUTH','EHLO','HELO','STARTTLS','MAIL FROM','RCPT TO'].includes(error.command??'');await finish(rejected?'ERROR':'INCIERTO',null,rejected?'El servidor rechazó el correo.':'No se pudo confirmar la entrega. Revise Gmail antes de reenviar.');return;}
 await finish(result.accepted?.length===expected?'ENVIADO':result.accepted?.length?'INCIERTO':'ERROR',result.messageId??null,result.accepted?.length===expected?null:'No se confirmó la entrega a todos los destinatarios. Revise Gmail antes de reenviar.');
}
export async function customerEmailWorker(send:(message:Data)=>Promise<{accepted?:unknown[];messageId?:string}>){
 const job=await rpc('customer_communication_claim',{p_kind:'CORREO_CLIENTE'}) as Data|null;if(!job)return false;
 await deliverCustomerEmail(job,send,(status,message,error)=>rpc('payment_email_finish',{p_id:job.id,p_lease:job.lease,p_status:status,p_message:message,p_error:error}));return true;
}

import {customerMailRecipients} from './customer-mail-recipients.js';
import {customerEmailWorker} from './customer-personal-email.js';
import {statementReplyConnection} from './statement-replies.js';
import {requireCustomerStatementAccess,requireStatementSettingsAccess,customerStatementCapabilities,statementRpc} from './statement-access.service.js';
import {buildAccountStatementSnapshot} from '../../../public/account-statement-pdf-snapshot.js';
import {statementToday,validStatementCutoff} from '../../../public/statement-cutoff.js';
import {accountStatementNativePdf} from '../reports/account-statement-native-pdf.js';
import nodemailer from 'nodemailer';
import { cleanBody, escapeHtml as esc, validateTemplate } from './payment-email.js';
import { rpc, smtpStatus } from './email-notification.service.js';
import { pollMilliseconds, startAdaptivePoller } from '../../core/runtime/adaptive-poller.js';

export const statementTags=['empresa_nombre','cliente_nombre','fecha_corte','saldo_total','moneda','saldos_por_moneda'];
export const statementSubject='Estado de cuenta · {{empresa_nombre}} · {{fecha_corte}}';
export const statementBody='<p>Estimado/a <strong>{{cliente_nombre}}</strong>:</p><p>Adjuntamos su estado de cuenta con fecha de corte al <strong>{{fecha_corte}}</strong>, con documentos y saldos separados por su moneda original.</p><p>Saldos netos por moneda: <strong>{{saldos_por_moneda}}</strong>.</p><p>El PDF detalla los documentos pendientes, sus pagos aplicados y anticipos en cada moneda. Los importes de monedas distintas se presentan por separado.</p>';
type Row={currency_code?:string;document_number:string;issue_date:string;due_date:string;overdue_days:number;original_amount:number;applied_amount:number;pending:number;bucket:string};
type CurrencyGroup={moneda:string;saldo_total:number;rows:Row[];summary:{subledger:number;advances:number;netBalance:number}};
export type Statement={currency_groups?:CurrencyGroup[];currencyMode?:string;has_pending?:boolean;empresa_nombre:string;empresa_logo_url?:string;address?:string;cobros_nombre?:string|null;cobros_correo?:string|null;cobros_telefono?:string|null;cliente_nombre:string;customerCode:string;email:string;fecha_corte:string;saldo_total:number;moneda:string;note?:string;rows:Row[];summary:{subledger:number;advances:number;netBalance:number}};
const money=(v:unknown)=>Number(v||0).toLocaleString('es-CR',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('/'):v;
export function statementCurrencyGroups(s:Statement):CurrencyGroup[]{
 if(s.currencyMode==='ORIGINAL'&&s.rows.length){
  const groups=s.currency_groups;
  if(!groups?.length||groups.reduce((n,g)=>n+g.rows.length,0)!==s.rows.length||new Set(groups.map(g=>g.moneda)).size!==groups.length||groups.some(g=>!g.moneda||!Number.isFinite(Number(g.saldo_total))||g.rows.some(r=>r.currency_code!==g.moneda)))throw Error('No fue posible validar los documentos por moneda original. Actualice el estado de cuenta.');
 }
 return s.currency_groups?.length?s.currency_groups:[{moneda:s.moneda==='VARIAS'?'Sin movimiento':s.moneda,saldo_total:s.saldo_total??0,rows:s.rows,summary:s.summary}];
}
export function renderStatementEmail(subject:string,body:string,s:Statement){
 const valid=validateTemplate(subject,body,statementTags);
 const original=s.currencyMode==='ORIGINAL',groups=statementCurrencyGroups(s),balances=groups.map(g=>money(g.saldo_total)+' '+g.moneda).join(' / ');
 const values:Record<string,string>={empresa_nombre:s.empresa_nombre,cliente_nombre:s.cliente_nombre,fecha_corte:date(s.fecha_corte),saldo_total:groups.length===1?money(groups[0].saldo_total):balances,moneda:groups.length===1?groups[0].moneda:'',saldos_por_moneda:balances};
 const merge=(v:string,html:boolean)=>v.replace(/{{\s*(\w+)\s*}}/g,(_,key:string)=>html?esc(values[key]):values[key]);
 const logo=s.empresa_logo_url&&/^https:\/\//.test(s.empresa_logo_url)?`<img src="${esc(s.empresa_logo_url)}" alt="${esc(s.empresa_nombre)}" style="max-height:60px;max-width:200px">`:'';
 const contact=[['Encargado/a',s.cobros_nombre],['Correo electrónico',s.cobros_correo],['Teléfono',s.cobros_telefono]].filter((entry):entry is [string,string]=>typeof entry[1]==='string'&&!!entry[1].trim());
 const contactIntro='Para consultas sobre su estado de cuenta o para informar un pago, comuníquese con nuestro Departamento de Cobros.';
 const contactHtml=contact.length?`<p style="margin:22px 0 12px">${contactIntro}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0faf7;border:1px solid #cce7de;border-left:4px solid #0e9e82;border-radius:6px;margin:0 0 22px"><tr><td style="padding:18px 20px"><strong style="display:block;color:#0b3270;font-size:16px;margin-bottom:12px">Departamento de Cobros</strong>${contact.map(([label,value])=>`<p style="margin:6px 0;font-size:14px;overflow-wrap:anywhere"><span style="color:#536d80">${label}:</span> <strong style="color:#153c57">${label==='Correo electrónico'&&/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(value)?`<a href="mailto:${esc(value)}" style="color:#0b5c92;text-decoration:underline">${esc(value)}</a>`:esc(value)}</strong></p>`).join('')}</td></tr></table>`:`<p>${contactIntro}</p>`;
 const currencyNotice=original?(groups.length===1?'Todos los documentos de este estado de cuenta están registrados en '+groups[0].moneda+'. Los importes se conservan en su moneda original.':'Cada moneda se presenta por separado. No se convierten ni se suman importes de monedas distintas.'):'Importes en moneda local.';
 const balanceTable=`<section style="margin:24px 0;border:1px solid #dce6ef;border-radius:8px;overflow:hidden"><h2 style="font-size:16px;color:#0b3270;margin:0;padding:16px;background:#eef4fb">Saldos por moneda al ${esc(date(s.fecha_corte))}</h2><table aria-label="Saldos por moneda" width="100%" cellpadding="10" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;overflow-wrap:anywhere;font-size:13px"><thead><tr style="background:#0b3270;color:white"><th align="left">Moneda</th><th align="right">Documentos</th><th align="right">Anticipos</th><th align="right">Saldo neto</th></tr></thead><tbody>${groups.map(g=>`<tr><td style="border-bottom:1px solid #e2e8f0"><strong>${esc(g.moneda)}</strong></td><td align="right" style="border-bottom:1px solid #e2e8f0">${money(g.summary.subledger)}</td><td align="right" style="border-bottom:1px solid #e2e8f0">${money(g.summary.advances)}</td><td align="right" style="border-bottom:1px solid #e2e8f0;background:#edf8f3;color:#08765f"><strong>${money(g.saldo_total)} ${esc(g.moneda)}</strong></td></tr>`).join('')}</tbody></table><div style="padding:14px 16px;font-size:12px;color:#617588"><p style="margin:0 0 8px">${esc(currencyNotice)}</p><p style="margin:0">Documentos: saldo pendiente de las facturas. Anticipos: pagos recibidos sin aplicar. Saldo neto: documentos menos anticipos; un valor negativo representa saldo a favor.</p><p style="margin:8px 0 0">El PDF adjunto contiene el detalle de los documentos y sus aplicaciones, separado por moneda.</p></div></section>`;
 const html=`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#334155"><div style="max-width:650px;margin:24px auto;background:white;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden"><div style="background:#0b3270;padding:24px;text-align:center;color:white">${logo}<p>${esc(s.empresa_nombre)}</p></div><div style="padding:30px;line-height:1.6"><h1 style="font-size:24px;color:#0b3270">Estado de cuenta</h1>${cleanBody(merge(valid.body,true))}${contactHtml}${balanceTable}${s.note?`<p style="white-space:pre-wrap">${esc(s.note)}</p>`:''}<p style="font-size:13px;color:#617588">Gracias por su atención y por mantener sus pagos al día.</p></div></div></body></html>`;
 return {subject:merge(valid.subject,false).replace(/[\r\n]/g,' ').slice(0,200),html,text:`${s.empresa_nombre}\nEstado de cuenta al ${date(s.fecha_corte)}\nEstimado/a ${s.cliente_nombre}:\nAdjuntamos su estado de cuenta. Saldos netos por moneda: ${balances}.\n${currencyNotice}\n${groups.map(g=>g.moneda+': documentos '+money(g.summary.subledger)+'; anticipos '+money(g.summary.advances)+'; saldo neto '+money(g.saldo_total)+' '+g.moneda).join('\n')}\nLe agradecemos revisar en el PDF adjunto el detalle de sus documentos y los pagos aplicados.\n\n${contactIntro}\n${contact.length?'Departamento de Cobros\n'+contact.map(([label,value])=>label+': '+value).join('\n')+'\n':''}${s.note||''}\nGracias por su atención y por mantener sus pagos al día.`};
}
export function statementPdfSnapshot(s:Statement){
 const group=statementCurrencyGroups(s)[0];s={...s,...group};
 const amount=(value:number)=>money(value)+' '+s.moneda;
 const buckets:Record<string,string>={CURRENT:'Por vencer','1_30':'1 - 30 días','31_60':'31 - 60 días','61_90':'61 - 90 días','91_120':'91 - 120 días',OVER_120:'Más de 120 días'};
 const totals=new Map<string,number>();for(const row of s.rows)totals.set(row.bucket,(totals.get(row.bucket)??0)+Number(row.pending));
 return buildAccountStatementSnapshot({company:s.empresa_nombre,companyLogo:s.empresa_logo_url,cutoff:date(s.fecha_corte),currency:(s.currencyMode==='ORIGINAL'?'Moneda original (':'Moneda local (')+s.moneda+')',partyLabel:'Cliente',partyName:s.cliente_nombre,partyCode:'Código: '+s.customerCode,partyContact:s.email,balance:amount(s.saldo_total),documentBalance:amount(s.summary.subledger),aging:Object.entries(buckets).map(([key,label])=>({label,value:amount(totals.get(key)??0)})),documents:s.rows.map(row=>[row.document_number,date(row.issue_date),date(row.due_date),String(row.overdue_days),amount(row.original_amount),amount(row.applied_amount),amount(row.pending)]),summary:[{label:'Saldo de documentos',value:amount(s.summary.subledger)},{label:'Anticipos / sin aplicar',value:amount(s.summary.advances)},{label:'Saldo neto',value:amount(s.saldo_total)}]});
}
export async function statementPdf(s:Statement){
 const fileName=('estado_cuenta_'+s.customerCode+'_'+s.fecha_corte).replace(/[^a-zA-Z0-9._-]/g,'-').slice(0,115)+'.pdf';
 const snapshots=statementCurrencyGroups(s).map(group=>statementPdfSnapshot({...s,...group,currency_groups:[group]}));
 return {fileName,mimeType:'application/pdf',base64:(await accountStatementNativePdf(snapshots[0],snapshots.slice(1))).toString('base64')};
}
export async function statementSettings(authorization:string,action:string,payload:Record<string,unknown>){
 await requireStatementSettingsAccess(authorization,action);
 if(action==='save'){const day=Number(payload.day??1),time=String(payload.time??'08:00');if(!Number.isInteger(day)||day<1||day>31||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Seleccione un día entre 1 y 31 y una hora válida.');const valid=validateTemplate(String(payload.subject||''),String(payload.body||''),statementTags);return statementRpc(authorization,'statement_settings',{p_action:'save',p_payload:{...valid,active:payload.active===true,day,time}});}
 const data=await statementRpc(authorization,'statement_settings',{p_action:'get'}),defaults=data.defaults||{subject:statementSubject,body:statementBody};
 if(action==='preview')return renderStatementEmail(String(payload.subject||defaults.subject),String(payload.body||defaults.body),{empresa_nombre:data.subsidiary.name,empresa_logo_url:data.subsidiary.logo,cobros_nombre:data.subsidiary.cobros_nombre,cobros_correo:data.subsidiary.cobros_correo,cobros_telefono:data.subsidiary.cobros_telefono,currencyMode:'ORIGINAL',currency_groups:[{moneda:'USD',saldo_total:1500,rows:[],summary:{subledger:1700,advances:200,netBalance:1500}},{moneda:'EUR',saldo_total:750,rows:[],summary:{subledger:750,advances:0,netBalance:750}}],cliente_nombre:'Cliente de ejemplo',customerCode:'CLI-EJEMPLO',email:'cliente@example.invalid',fecha_corte:'2026-08-31',saldo_total:1500,moneda:'USD',rows:[],summary:{subledger:1500,advances:0,netBalance:1500}});
 if(data.template)data.template.cuerpo_template=cleanBody(data.template.cuerpo_template);
 return {...data,transport:smtpStatus(),defaults};
}
export async function customerStatement(authorization:string,id:number,action:string,payload:Record<string,unknown>){
 await requireCustomerStatementAccess(authorization,action);
 if(!Number.isSafeInteger(id)||id<=0)throw Error('Cliente inválido.');
 const cutoff=String(payload.cutoff||''),today=statementToday();if(!validStatementCutoff(cutoff,today))throw Object.assign(Error('Seleccione una fecha de corte válida, igual o anterior al '+today.split('-').reverse().join('/')+' (fecha de Costa Rica).'),{status:400});
 if(action==='send'){
  if(!smtpStatus().enabled)throw Error('El envío SMTP todavía no está activado en el servidor.');
  return statementRpc(authorization,'statement_send',{p_customer:id,p_cutoff:cutoff,p_note:String(payload.note||''),p_request:payload.requestId,p_sid:payload.subsidiaryId||null});
 }
 if(action==='thread'){const communication=String(payload.communicationId??'');if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(communication))throw Object.assign(Error('Seleccione una comunicacion valida.'),{status:400});const thread=await statementRpc(authorization,'statement_communication_thread',{p_customer:id,p_communication:communication,p_sid:payload.subsidiaryId||null});const original=thread.original;const rendered=original.payload.sent_subject&&original.payload.sent_body?{subject:original.payload.sent_subject,text:original.payload.sent_body}:renderStatementEmail(original.subject_template,original.body_template,original.payload);return{original:{...original,subject:original.payload.sent_subject||rendered.subject,body:original.payload.sent_body||rendered.text,payload:undefined,subject_template:undefined,body_template:undefined},replies:thread.replies};}
 const data=await statementRpc(authorization,'statement_customer',{p_customer:id,p_cutoff:cutoff,p_sid:payload.subsidiaryId||null});
 if(action==='pdf')return statementPdf(data.statement);
 let replies:any={counts:[],sync:null};try{replies=await statementRpc(authorization,'statement_reply_history',{p_customer:id,p_sid:payload.subsidiaryId||null});}catch{/* Delivery history stays available if reply synchronization is temporarily unavailable. */}
 const counts=new Map((replies.counts??[]).map((r:any)=>[r.communication_id,r]));data.history=(data.history??[]).map((row:any)=>({...row,reply_count:(counts.get(row.id)as any)?.total??0,last_reply_at:(counts.get(row.id)as any)?.latest??null}));
 return {...data,reception:{...statementReplyConnection(),mailbox:undefined,...replies.sync},transport:smtpStatus(),access:await customerStatementCapabilities(authorization)};
}
export async function deliverStatement(job:any,send:(message:any)=>Promise<any>,finish:(status:string,message:string|null,error:string|null)=>Promise<unknown>,pdf=statementPdf,archive?:(subject:string,body:string)=>Promise<unknown>){
 let message,attachment,recipients:string[],cc:string[],expected:number;
 try{({to:recipients,cc,total:expected}=customerMailRecipients(job.destinatario,job.payload));message=renderStatementEmail(job.asunto_template,job.cuerpo_template,job.payload);}catch{await finish('ERROR',null,'No fue posible preparar el correo. Revise el destinatario y la plantilla del estado de cuenta.');return;}
 try{attachment=await pdf(job.payload);}catch{await finish('ERROR',null,'No fue posible generar el PDF del estado de cuenta. Intente nuevamente; si el problema continúa, comuníquese con Soporte.');return;}
 let result;
 try{result=await send({from:process.env.SMTP_FROM,...(statementReplyConnection().enabled?{replyTo:statementReplyConnection().mailbox!}:{}),to:recipients.length===1?recipients[0]:recipients,...(cc.length?{cc:cc.length===1?cc[0]:cc}:{}),...message,attachments:[{filename:attachment.fileName,content:Buffer.from(attachment.base64,'base64'),contentType:'application/pdf'}],disableFileAccess:true,disableUrlAccess:true});}
 catch(cause){const e=cause as {responseCode?:number;command?:string};const rejected=!!e.responseCode||['CONN','AUTH','EHLO','HELO','STARTTLS','MAIL FROM','RCPT TO'].includes(e.command||'');await finish(rejected?'ERROR':'INCIERTO',null,rejected?'El servidor SMTP rechazó el envío.':'Resultado SMTP sin confirmar. Verifique el servidor antes de reenviar.');return;}
 if(result.accepted?.length&&archive){try{await archive(message.subject,message.text);}catch{console.error('Estados de cuenta: no fue posible conservar el contenido del envio.');}}
 await finish(result.accepted?.length===expected?'ENVIADO':result.accepted?.length?'INCIERTO':'ERROR',result.messageId||null,result.accepted?.length===expected?null:result.accepted?.length?'Env\u00edo parcial: verifique los destinatarios aceptados en el servidor antes de reenviar.':'El servidor no acept\u00f3 los destinatarios.');
}
export function startStatementNotifications(){
 if(!smtpStatus().enabled)return;
 const port=Number(process.env.SMTP_PORT||587),transport=nodemailer.createTransport({host:process.env.SMTP_HOST,port,secure:port===465,requireTLS:port!==465,auth:process.env.SMTP_USER?{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD}:undefined,connectionTimeout:15000,greetingTimeout:15000,socketTimeout:45000,disableFileAccess:true,disableUrlAccess:true});
 let lastSchedule=0;
 const idleMilliseconds=pollMilliseconds(process.env.NOTIFICATION_QUEUE_POLL_MS);
 startAdaptivePoller(async()=>{
  if(Date.now()-lastSchedule>60000){await rpc('statement_schedule',{});lastSchedule=Date.now();}
  let personal=false;try{personal=await customerEmailWorker(m=>transport.sendMail(m));}catch{console.error('Correo de clientes: no fue posible procesar la cola.');}
  const job=await rpc('customer_communication_claim',{p_kind:'ESTADO_CUENTA'});if(!job)return personal;
  await deliverStatement(job,m=>transport.sendMail(m),(status,message,error)=>rpc('payment_email_finish',{p_id:job.id,p_lease:job.lease,p_status:status,p_message:message,p_error:error}),statementPdf,(subject,body)=>rpc('statement_archive_sent_content',{p_id:job.id,p_subject:subject,p_body:body}));
  return true;
 },{idleMilliseconds,onError:()=>console.error('Estados de cuenta: no se pudo completar el ciclo de envío.')});
}

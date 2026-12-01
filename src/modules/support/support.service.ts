import {createHash} from 'node:crypto';
import nodemailer from 'nodemailer';
import {fetchSupabase,getSupabaseConfig,supabaseApiHeaders} from '../../core/database/supabase.client.js';
import {validateNewJournalSupport} from '../../core/security/support-payload-validation.js';
import {rpc,smtpStatus} from '../notifications/email-notification.service.js';
import {escapeHtml} from '../notifications/payment-email.js';
import {tryPublicAppUrl} from '../../shared/services/public-app-url.js';
import {pollMilliseconds,startAdaptivePoller} from '../../core/runtime/adaptive-poller.js';

type ObjectData=Record<string,unknown>;
type Upload={name:string;mime:string;size:number;bytes:Buffer;extension:string};
const actions=new Set(['options','list','get','create','reply','catalog-save','settings-save','reassign','dashboard']);
const types=new Map([
 ['pdf','application/pdf'],['png','image/png'],['jpg','image/jpeg'],['jpeg','image/jpeg'],
 ['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
 ['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],['txt','text/plain'],['csv','text/csv']
]);
function failure(message:string,status=400):never{throw Object.assign(new Error(message),{status});}
function object(value:unknown):ObjectData{if(!value||typeof value!=='object'||Array.isArray(value))failure('Solicitud inválida.');return value as ObjectData;}
function requestId(value:unknown){const id=String(value??'').toLowerCase();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))failure('Identificador de solicitud inválido.');return id;}
async function call(authorization:string,action:string,payload:ObjectData={}){
 const config=getSupabaseConfig();if(!config)failure('El servicio de soporte no está disponible.',503);
 const response=await fetchSupabase(new URL(`/rest/v1/rpc/${action==='dashboard'?'support_dashboard':'support_action'}`,config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify(action==='dashboard'?{p_payload:payload}:{p_action:action,p_payload:payload}),redirect:'error'});
 const data=await response.json() as ObjectData;
 if(!response.ok){const code=String(data?.code??'');
  if(code==='42501'||response.status===401||response.status===403)failure('Soporte está disponible únicamente para Administrador con una sesión activa.',response.status===401?401:403);
  if(code==='40001')failure(action==='settings-save'?'La configuración cambió. Actualice antes de guardar.':action==='catalog-save'?'El catálogo cambió. Actualice antes de guardar.':'El caso cambió. Actualice el detalle antes de continuar.',409);
  if(code==='P0002')failure('El caso o adjunto no está disponible.',404);
  if(code==='23505')failure('El código o nombre ya existe. Revise el catálogo.',409);
  if(code==='P0001')failure(String(data.message||'Revise los datos del caso.'));
  if(action==='settings-save'){
   const constraint=String(data.constraint??/violates check constraint "([a-z0-9_]+)"/.exec(String(data.message??''))?.[1]??'');
   const message=({service_levels_check:'El plazo de resolución debe ser igual o mayor al de primera respuesta.',service_levels_check1:'El aviso anticipado debe ser menor al plazo de primera respuesta.',service_levels_response_minutes_check:'El plazo de primera respuesta debe ser de al menos 15 minutos.',service_levels_reminder_repeat_minutes_check:'La repetición de avisos debe ser de al menos una hora laboral.'} as Record<string,string>)[constraint];
   failure(message||'No fue posible guardar la configuración de Tiempos y avisos. Intente nuevamente.');
  }
  failure('No fue posible procesar el caso. Revise los campos e intente nuevamente.',400);
 }
 return data;
}
export function validateSupportFiles(value:unknown):Upload[]{
 if(value===undefined)return[];
 if(!Array.isArray(value)||value.length>3)failure('Puede adjuntar hasta tres archivos de 5 MB.');
 return value.map(input=>{
  const f=object(input),extension=String(f.name??'').split('.').pop()?.toLowerCase()||'',mime=types.get(extension);
  if(!mime)failure('Adjunte PDF, PNG, JPG, DOCX, XLSX, TXT o CSV.');
  const parsed=validateNewJournalSupport({support_type:'Archivo',display_name:f.name,file_name:f.name,mime_type:mime,file_size:f.size,file_data:f.data});
  if(parsed.support_type!=='Archivo')failure('Adjunto inválido.');
  const bytes=Buffer.from(parsed.file_data.slice(parsed.file_data.indexOf(',')+1),'base64');
  if(['docx','xlsx'].includes(extension)&&!bytes.subarray(0,4).equals(Buffer.from([80,75,3,4])))failure('El contenido del archivo de Office no es válido.');
  if(['txt','csv'].includes(extension)&&bytes.includes(0))failure('El archivo de texto contiene datos binarios.');
  return{name:parsed.file_name,mime,size:bytes.length,bytes,extension};
 });
}
function storage(){const config=getSupabaseConfig(),key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!config||!key)failure('El almacenamiento privado no está disponible.',503);return{...config,key};}
function validPath(path:string){return /^[1-9][0-9]*\/[a-f0-9-]{36}\/[0-2]-[a-f0-9]{64}\.(pdf|png|jpg|jpeg|docx|xlsx|txt|csv)$/.test(path);}
async function uploadFiles(uid:unknown,rid:string,files:Upload[]){
 if(!files.length)return[];
 if(!/^[1-9][0-9]*$/.test(String(uid)))failure('El usuario no está disponible.',403);
 const config=storage(),result:ObjectData[]=[];
 for(const [index,file] of files.entries()){
  const path=`${uid}/${rid}/${index}-${createHash('sha256').update(file.bytes).digest('hex')}.${file.extension}`;
  const response=await fetch(new URL(`/storage/v1/object/gentia-support/${path}`,config.url),{method:'POST',headers:supabaseApiHeaders({apikey:config.key,Authorization:`Bearer ${config.key}`,'Content-Type':file.mime,'x-upsert':'false'}),body:file.bytes as unknown as BodyInit,signal:AbortSignal.timeout(30000),redirect:'error'});
  if(!response.ok){let duplicate=false;if(response.status===400||response.status===409){const e=await response.json() as ObjectData;duplicate=e.error==='Duplicate'||e.statusCode==='409'||e.statusCode===409;}if(!duplicate)failure('No fue posible guardar un adjunto. Puede reintentar el envío.',503);}
  result.push({name:file.name,mime:file.mime,size:file.size,path});
 }
 return result;
}
export async function supportAction(authorization:string,action:string,input:ObjectData){
 if(!actions.has(action))failure('Operación inválida.');
 if(!/^Bearer\s+\S+$/i.test(authorization||''))failure('Debe iniciar sesión.',401);
 if(action==='create'||action==='reply'){
  // Authorize in the database before decoding files or using privileged storage.
  const options=await call(authorization,'options');
  const rid=requestId(input.request_id),prior=await call(authorization,'lookup',{request_id:rid});
  if(prior){if(action==='reply'&&String(prior.id)!==String(input.id))failure('La solicitud pertenece a otro caso.',409);return prior;}
  if(action==='create'){
   const allowed=options.subsidiaries as ObjectData[];
   if(!allowed.some(s=>String(s.id)===String(input.subsidiary_id)))failure('La subsidiaria no está autorizada.',403);
  }else await call(authorization,'get',{id:input.id});
  const files=validateSupportFiles(input.files),metadata=await uploadFiles(object(options.user).id,rid,files);
  return call(authorization,action,{...input,request_id:rid,files:metadata});
 }
 const result=await call(authorization,action,input);
 return action==='options'?{...result,transport:smtpStatus()}:result;
}
export async function supportFile(authorization:string,caseId:number,fileId:number){
 const file=await call(authorization,'file',{id:caseId,file_id:fileId}),path=String(file.object_path??'');
 if(!validPath(path))failure('Adjunto inválido.',404);
 const config=storage(),response=await fetch(new URL(`/storage/v1/object/authenticated/gentia-support/${path}`,config.url),{headers:supabaseApiHeaders({apikey:config.key,Authorization:`Bearer ${config.key}`}),signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!response.ok)failure('No fue posible descargar el adjunto.',404);
 const size=Number(file.size),declared=Number(response.headers.get('content-length'));
 if(!Number.isSafeInteger(size)||size<1||size>5*1024*1024||declared>5*1024*1024)failure('Adjunto inválido.',400);
 const reader=response.body?.getReader(),chunks:Uint8Array[]=[];let length=0;
 if(!reader)failure('No fue posible descargar el adjunto.',503);
 for(;;){const chunk=await reader.read();if(chunk.done)break;length+=chunk.value.length;if(length>5*1024*1024){await reader.cancel();failure('Adjunto inválido.');}chunks.push(chunk.value);}
 if(length!==size)failure('El adjunto no coincide con el tamaño registrado.');
 return{fileName:String(file.name),mimeType:String(file.mime),buffer:Buffer.concat(chunks)};
}
type Job={id:string;lease:string;recipient:string;payload:ObjectData};
export function renderSupportEmail(payload:ObjectData){
 const subject=`${String(payload.number)} · ${String(payload.heading)}`.replace(/[\r\n]/g,' ').slice(0,200);
 const root=tryPublicAppUrl({rootOnly:true,disallowLocalhost:true}),link=root?new URL(`/support.html?case=${encodeURIComponent(String(payload.id))}`,root).href:'';
 const state=({NUEVO:'Nuevo',EN_PROCESO:'En proceso',ESPERANDO_USUARIO:'Esperando al solicitante',RESUELTO:'Resuelto'} as Record<string,string>)[String(payload.status)]||String(payload.status);
 const rows=[['Caso',payload.number],['Asunto',payload.subject],['Sociedad',payload.company],['Solicitante',payload.requester],['Prioridad',payload.priority],['Estado',state]];
 const timezone=String(payload.timezone||'America/Costa_Rica');
 const formatted=(value:unknown)=>new Intl.DateTimeFormat('es-CR',{dateStyle:'medium',timeStyle:'short',timeZone:timezone}).format(new Date(String(value)));
 if(payload.assignee)rows.push(['Responsable',payload.assignee]);
 if(payload.due_at)rows.push([payload.milestone==='RESPONSE'?'Límite de primera respuesta':'Límite de resolución',`${formatted(payload.due_at)} (${timezone})`]);
 else{if(payload.first_response_due_at)rows.push(['Primera respuesta hasta',`${formatted(payload.first_response_due_at)} (${timezone})`]);if(payload.resolution_due_at)rows.push(['Resolución hasta',`${formatted(payload.resolution_due_at)} (${timezone})`]);}
 const text=`GENTIA · Soporte\n${payload.heading}\n\n${rows.map(([k,v])=>`${k}: ${v}`).join('\n')}\n\n${payload.body}${link?`\n\nVer caso: ${link}`:''}\n\nResponda desde el módulo de Soporte en Gentia.`;
 const html=`<!doctype html><html lang="es"><body style="margin:0;background:#f3f6fb;font-family:Arial,sans-serif;color:#19324d"><table role="presentation" width="100%"><tr><td align="center" style="padding:28px 12px"><table role="presentation" style="max-width:640px;width:100%;background:white;border:1px solid #dce5ef;border-radius:14px;overflow:hidden" cellspacing="0"><tr><td style="background:#082f6c;padding:28px;color:white"><div style="font-size:25px;font-weight:bold;letter-spacing:3px">GENTIA</div><div style="color:#79e2ca;font-size:12px;letter-spacing:2px;margin-top:5px">CENTRO DE SOPORTE</div><h1 style="font-size:22px;margin:24px 0 0">${escapeHtml(payload.heading)}</h1></td></tr><tr><td style="padding:28px"><table role="presentation" width="100%">${rows.map(([k,v])=>`<tr><td style="padding:8px;color:#667d94">${escapeHtml(k)}</td><td style="padding:8px;font-weight:bold">${escapeHtml(v)}</td></tr>`).join('')}</table><div style="white-space:pre-wrap;background:#f4f8fb;border-left:3px solid #04a987;padding:18px;margin-top:20px;line-height:1.6">${escapeHtml(payload.body)}</div>${link?`<p style="margin:26px 0"><a style="background:#082f6c;color:white;text-decoration:none;padding:12px 20px;border-radius:7px" href="${escapeHtml(link)}">Ver caso en Gentia</a></p>`:''}<p style="font-size:12px;color:#667d94">Responda desde el módulo de Soporte para conservar el historial y los adjuntos del caso.</p></td></tr></table></td></tr></table></body></html>`;
 return{subject,text,html};
}
export async function deliverSupportJob(job:Job,send:(message:ObjectData)=>Promise<{accepted?:unknown[];messageId?:string}>,finish:(status:string,message:string|null,error:string|null)=>Promise<unknown>){
 if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(job.recipient)){await finish('ERROR',null,'Destinatario inválido.');return;}
 let outcome;
 try{outcome=await send({from:process.env.SMTP_FROM,to:job.recipient,...renderSupportEmail(job.payload),disableFileAccess:true,disableUrlAccess:true});}
 catch(cause){const e=cause as{responseCode?:number;command?:string};const known=!!e.responseCode||['CONN','AUTH','EHLO','HELO','STARTTLS','MAIL FROM','RCPT TO'].includes(e.command??'');await finish(known?'ERROR':'INCIERTO',null,known?'El servidor de correo rechazó el aviso.':'No se pudo confirmar el envío. Revise el SMTP antes de reenviar.');return;}
 await finish(outcome.accepted?.length?'ENVIADO':'ERROR',outcome.messageId??null,outcome.accepted?.length?null:'El servidor de correo no aceptó al destinatario.');
}
export function startSupportNotifications(){
 if(!smtpStatus().enabled)return;
 const port=Number(process.env.SMTP_PORT||587),transport=nodemailer.createTransport({host:process.env.SMTP_HOST,port,secure:port===465,requireTLS:port!==465,auth:process.env.SMTP_USER?{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD}:undefined,connectionTimeout:15000,greetingTimeout:15000,socketTimeout:45000,disableFileAccess:true,disableUrlAccess:true});
 let lastSchedule=0;
 startAdaptivePoller(async()=>{
  if(Date.now()-lastSchedule>=60000){await rpc('support_schedule_reminders',{});lastSchedule=Date.now();}
  const job=await rpc('support_email_claim',{}) as Job|null;if(!job)return false;
  await deliverSupportJob(job,m=>transport.sendMail(m),(status,message,error)=>rpc('support_email_finish',{p_id:job.id,p_lease:job.lease,p_status:status,p_message:message,p_error:error}));return true;
 },{idleMilliseconds:pollMilliseconds(process.env.NOTIFICATION_QUEUE_POLL_MS),onError:()=>console.error('Soporte: no fue posible completar el ciclo de avisos.')});
}

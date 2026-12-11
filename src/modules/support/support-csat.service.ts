import {publicAppUrl} from '../../shared/services/public-app-url.js';
import {createHash,createHmac} from 'node:crypto';
import {rpc} from '../notifications/email-notification.service.js';
import {escapeHtml as esc} from '../notifications/payment-email.js';

type Data=Record<string,any>;
export const csatLabels=['Muy insatisfecho','Insatisfecho','Neutral','Satisfecho','Muy satisfecho'];
export function csatToken(surveyId:string,secret=process.env.CSAT_TOKEN_SECRET||process.env.SUPABASE_SERVICE_ROLE_KEY){
 if(!secret||!/^[a-f0-9-]{36}$/i.test(surveyId))throw Error('La encuesta no está configurada.');
 // A random survey UUID plus a secret PRF gives a unique, unguessable token.
 // Only its SHA-256 hash is persisted; reminders regenerate the same token.
 return createHmac('sha256',secret).update('gentia:csat:v1:'+surveyId).digest('hex');
}
export const csatHash=(token:string)=>createHash('sha256').update(token).digest('hex');
function publicOrigin(){return publicAppUrl({rootOnly:true,disallowLocalhost:true}).origin;}
export function renderCsatEmail(s:Data,token:string,origin=publicOrigin()){
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('Token inválido.');
 const base=new URL(origin);if(base.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(base.hostname))throw Error('Dirección inválida.');
 const date=(value:string)=>new Intl.DateTimeFormat('es-CR',{dateStyle:'long',timeStyle:'short',timeZone:s.timezone||'America/Costa_Rica'}).format(new Date(value));
 const expiry=new Intl.DateTimeFormat('es-CR',{dateStyle:'long',timeZone:s.timezone||'America/Costa_Rica'}).format(new Date(s.expires_at));
 const question='¿Cómo califica la atención recibida en este caso?';
 const reminder=s.kind==='RECORDATORIO';
 const links=csatLabels.map((label,index)=>({label,score:index+1,url:`${base.origin}/encuesta/${token}?nota=${index+1}`}));
 const html=`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media(max-width:480px){.csat-choice{display:block!important;width:100%!important;padding:4px 0!important}.csat-choice a{padding:12px!important}.csat-score{display:inline-block!important;width:34px;vertical-align:middle}.csat-label{display:inline-block!important;height:auto!important;margin:0!important;font-size:13px!important;vertical-align:middle}}</style></head><body style="margin:0;background:#f1f5fa;font-family:Arial,Helvetica,sans-serif;color:#183650"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="620" cellpadding="0" cellspacing="0" style="width:100%;max-width:620px;background:#fff;border:1px solid #dce6ef;border-radius:12px"><tr><td style="background:#0b3270;padding:26px;color:#fff;border-top:4px solid #12b79a"><strong style="font-size:23px">GENTIA</strong><p style="margin:9px 0 0;color:#b9ede3;font-size:12px">CENTRO DE SOPORTE · SU OPINIÓN NOS AYUDA A MEJORAR</p></td></tr><tr><td style="padding:26px"><h1 style="font-size:23px;color:#0b3270;margin:0 0 18px">${reminder?'Aún puede compartir su opinión':'Su caso fue resuelto'}</h1><p style="font-size:14px;line-height:1.7">Hola, ${esc(s.requester_name)}:</p><p style="font-size:14px;line-height:1.7">${reminder?'Le recordamos que puede calificar la atención recibida. Esta es la única invitación de recordatorio.':'Gracias por utilizar el centro de soporte. Nos gustaría conocer cómo fue su experiencia.'}</p><table role="presentation" width="100%" cellpadding="13" cellspacing="0" style="background:#f0f6fb;font-size:13px;line-height:1.7;border-left:3px solid #16a38c"><tr><td><strong>${esc(s.number)}</strong><br>${esc(s.title)}<br>Responsable: ${esc(s.assignee)}<br>Resolución: ${esc(date(s.resolved_at))}</td></tr></table><h2 style="font-size:18px;line-height:1.5;color:#123e68;margin:25px 0 8px">${question}</h2><p style="font-size:12px;color:#61778b;line-height:1.6">1 = Muy insatisfecho · 5 = Muy satisfecho. Elija una opción; podrá cambiarla y agregar un comentario antes de confirmar.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr>${links.map(link=>`<td class="csat-choice" width="20%" align="center" valign="top" style="padding:4px 2px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#0b3270" style="border:1px solid #0b3270;border-radius:7px"><a href="${esc(link.url)}" aria-label="${link.score}: ${esc(link.label)}" style="display:block;color:#fff;text-decoration:none;padding:15px 3px;font-size:23px;font-weight:bold"><span class="csat-score" style="display:block">${link.score}</span><span class="csat-label" style="display:block;height:34px;margin-top:8px;font-size:11px;font-weight:normal;line-height:1.4;overflow-wrap:anywhere;word-wrap:break-word">${esc(link.label)}</span></a></td></tr></table></td>`).join('')}</tr></table><p style="font-size:12px;color:#627b8f;line-height:1.7;margin-top:22px">Su respuesta toma menos de 1 minuto. El enlace vence el ${esc(expiry)}. No necesita iniciar sesión. La calificación se registra únicamente al pulsar Confirmar.</p></td></tr><tr><td style="padding:17px 26px;background:#f5f8fc;border-top:1px solid #e2eaf2;font-size:11px;color:#71889b;line-height:1.6">GENTIA · Encuesta de satisfacción de soporte<br>Si el caso se reabre, este enlace quedará invalidado.</td></tr></table></td></tr></table></body></html>`;
 return{subject:`${reminder?'Recordatorio: ':''}¿Cómo fue la atención de su caso ${String(s.number).replace(/[\r\n]/g,' ')}?`,html,text:`Hola, ${s.requester_name}:\n${s.number} · ${s.title}\nResponsable: ${s.assignee}\nResolución: ${date(s.resolved_at)}\n\n${question}\n${links.map(l=>`${l.score} = ${l.label}: ${l.url}`).join('\n')}\n\nComentario opcional, hasta 500 caracteres. La respuesta se guarda al confirmar.\nSu respuesta toma menos de 1 minuto. El enlace vence el ${expiry}.`};
}
export async function csatWorkerCycle(schedule:boolean,send:(message:Data)=>Promise<{accepted?:unknown[];messageId?:string}>,call=rpc){
 if(schedule)await call('support_csat_schedule',{});
 const job=await call('support_csat_claim',{})as Data|null;if(!job)return false;
 const finish=(status:string,message:string|null,error:string|null)=>call('support_csat_finish',{p_id:job.id,p_lease:job.lease,p_status:status,p_message:message,p_error:error});
 let snapshot:Data,mail:ReturnType<typeof renderCsatEmail>;
 try{const token=csatToken(job.survey_id);snapshot=await call('support_csat_prepare',{p_id:job.id,p_lease:job.lease,p_token_hash:csatHash(token)});if(!snapshot){await finish('OMITIDO',null,'La encuesta dejó de estar disponible.');return true;}if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(snapshot.recipient))throw Error();mail=renderCsatEmail(snapshot,token);}
 catch{await finish('ERROR',null,'No fue posible preparar la encuesta. Revise el correo y la configuración.');return true;}
 let result;try{result=await send({from:process.env.SMTP_FROM,to:snapshot.recipient,...mail,disableFileAccess:true,disableUrlAccess:true});}
 catch(cause){const e=cause as{responseCode?:number;command?:string};const known=!!e.responseCode||['CONN','AUTH','EHLO','HELO','STARTTLS','MAIL FROM','RCPT TO'].includes(e.command||'');await finish(known?'ERROR':'INCIERTO',null,known?'El servidor rechazó la encuesta.':'Entrega sin confirmar; no se reenvía automáticamente.');return true;}
 await finish(result.accepted?.length?'ENVIADO':'ERROR',result.messageId||null,result.accepted?.length?null:'El servidor no aceptó al destinatario.');return true;
}
const limits=new Map<string,{count:number;until:number}>();
export async function publicCsat(input:unknown,ip:string,call=rpc){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Object.assign(Error('Solicitud inválida.'),{status:400});
 const data=input as Data;
 if(Object.keys(data).some(k=>!['token','action','score','comment'].includes(k))||!['read','submit'].includes(data.action)||typeof data.token!=='string'||!/^[a-f0-9]{64}$/.test(data.token))throw Object.assign(Error('El enlace de la encuesta no es válido.'),{status:400});
 if(data.action==='submit'&&(!Number.isInteger(data.score)||data.score<1||data.score>5||typeof data.comment!=='string'||data.comment.length>500))throw Object.assign(Error('Seleccione una nota de 1 a 5 y un comentario de hasta 500 caracteres.'),{status:400});
 const key=csatHash(ip),now=Date.now();let limit=limits.get(key);if(!limit||limit.until<=now){limit={count:0,until:now+60000};if(limits.size>=5000)limits.delete(limits.keys().next().value!);limits.set(key,limit);}if(++limit.count>40)throw Object.assign(Error('Demasiadas solicitudes. Espere un minuto e intente nuevamente.'),{status:429});
 try{return await call('support_csat_public',{p_hash:csatHash(data.token),p_submit:data.action==='submit',p_score:data.action==='submit'?data.score:null,p_comment:data.action==='submit'?data.comment:''});}
 catch{throw Object.assign(Error('No fue posible consultar o guardar la encuesta. Intente nuevamente.'),{status:503});}
}
export async function csatStaff(auth:string,caseId:unknown){
 if(!Number.isSafeInteger(Number(caseId))||Number(caseId)<1)throw Object.assign(Error('Caso inválido.'),{status:400});
 try{return await rpc('support_csat_staff',{p_case:Number(caseId)},auth);}catch{throw Object.assign(Error('No tiene acceso a las encuestas de este caso.'),{status:403});}
}

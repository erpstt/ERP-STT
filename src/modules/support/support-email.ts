import {escapeHtml} from '../notifications/payment-email.js';
import {tryPublicAppUrl} from '../../shared/services/public-app-url.js';

type Payload=Record<string,unknown>;
const zoneNames:Record<string,string>={
 'America/Costa_Rica':'Hora de Costa Rica','America/Guayaquil':'Hora de Ecuador continental',
 'America/Bogota':'Hora de Colombia','America/Santo_Domingo':'Hora de República Dominicana',
 'America/Guatemala':'Hora de Guatemala','America/Lima':'Hora de Perú','America/Panama':'Hora de Panamá',
 'America/Mexico_City':'Hora de Ciudad de México','America/Argentina/Buenos_Aires':'Hora de Buenos Aires',
 'America/Sao_Paulo':'Hora de São Paulo','UTC':'Hora UTC'
};
type Deadline={title:string;date:string;explanation:string};

export function renderSupportEmail(payload:Payload){
 const number=String(payload.number||'Caso de soporte'),heading=String(payload.heading||'Actualización de su caso de soporte');
 const subject=`${number} · ${heading}`.replace(/[\r\n]+/g,' ').slice(0,200);
 const internal=payload.reminder===true||['RESPONSABLE','COORDINADOR'].includes(String(payload.audience));
 const state=String(payload.status||'NUEVO'),event=String(payload.event_type||'');
 const email=String(payload.assignee_email||payload.assignee||'').trim();
 const assignee=String(payload.assignee_name||'Equipo de soporte Gentia').trim();
 const stateLabel=({NUEVO:'Recibido',EN_PROCESO:'En proceso',ESPERANDO_USUARIO:internal?'Esperando al solicitante':'Esperando su información',RESUELTO:'Resuelto'} as Record<string,string>)[state]||state;
 const priority=({ALTA:'Alta',MEDIA:'Media',BAJA:'Baja'} as Record<string,string>)[String(payload.priority)]||String(payload.priority||'—');
 let timezone=String(payload.timezone||'America/Costa_Rica');
 try{new Intl.DateTimeFormat('es-CR',{timeZone:timezone});}catch{timezone='America/Costa_Rica';}
 const format=(value:unknown)=>{
  if(!value)return null;const parsed=new Date(String(value));
  if(!Number.isFinite(parsed.getTime()))return null;
  return new Intl.DateTimeFormat('es-CR',{dateStyle:'full',timeStyle:'short',timeZone:timezone}).format(parsed);
 };
 const zoneLabel=zoneNames[timezone]||'Hora local del equipo de soporte';
 const deadlines:Deadline[]=[];
 const addDeadline=(first:boolean,value:unknown)=>{const date=format(value);if(!date)return;
  deadlines.push({title:first?(internal?'Primer contacto con el solicitante':'Primer contacto del equipo'):'Fecha objetivo de solución',date,
   explanation:first?(internal?'Plazo para enviar una primera respuesta al solicitante.':'Fecha prevista para recibir una primera respuesta del equipo sobre su solicitud.')
   :(internal?'Plazo objetivo para registrar la solución del caso.':'Plazo previsto para resolver su solicitud. El equipo le informará los avances o cualquier ajuste necesario.')});
 };
 if(state!=='RESUELTO'&&state!=='ESPERANDO_USUARIO'){
  if(payload.due_at)addDeadline(payload.milestone==='RESPONSE',payload.due_at);
  else{addDeadline(true,payload.first_response_due_at);addDeadline(false,payload.resolution_due_at);}
 }
 let intro=internal?'Este caso requiere atención del equipo de soporte. Consulte sus detalles y continúe el seguimiento en Gentia.':'Puede consultar el avance de su caso y responder desde Gentia en cualquier momento.';
 if(event==='CREATE'||(!event&&heading.toLowerCase().includes('fue creado')))intro=internal?'Tiene un nuevo caso de soporte asignado. Revise la solicitud y contacte al solicitante dentro del plazo indicado.':'Recibimos su solicitud y la asignamos a la persona que se indica a continuación. Le notificaremos por correo las actualizaciones de su caso.';
 else if(event==='ASSIGN')intro=internal?'Se actualizó la asignación de este caso de soporte. Revise sus detalles y los plazos de atención en Gentia.':'Actualizamos la persona responsable de atender su solicitud. Puede ver sus datos a continuación.';
 else if(event==='REPLY')intro=internal?'El caso tiene una nueva actualización. Revise el mensaje y su estado de atención en Gentia.':'Su caso tiene una nueva actualización. Revise el mensaje y el estado de su solicitud a continuación.';
 const notice=state==='ESPERANDO_USUARIO'
  ?(internal?'El plazo de solución está en pausa mientras se espera información del solicitante.':'Revise el mensaje del equipo y complete la información solicitada desde Gentia. El plazo de solución permanecerá en pausa hasta que se reanude la atención.')
  :state==='RESUELTO'?(internal?'El caso fue marcado como resuelto. La solución y el historial están disponibles en Gentia.':'El equipo marcó su caso como resuelto. Puede revisar la solución y continuar la conversación desde Gentia si necesita ayuda adicional.'):'';
 const root=tryPublicAppUrl({rootOnly:true,disallowLocalhost:true});
 const link=root?new URL(`/support.html?case=${encodeURIComponent(String(payload.id))}`,root).href:'';
 const fields=[['Asunto',payload.subject],['Sociedad / Empresa',payload.company],['Solicitante',payload.requester],['Prioridad',priority],['Estado actual',stateLabel]];
 const bodyTitle=event==='CREATE'?'Detalle de la solicitud':event==='ASSIGN'?'Asignación del caso':payload.reminder?'Seguimiento pendiente':'Mensaje del caso';
 const calendarNote='Los plazos se calculan dentro del horario laboral del equipo y excluyen los días no laborables.';
 const action='Para responder o adjuntar información, abra el caso en Gentia. Así toda la conversación queda registrada en su historial.';
 const text=`GENTIA · Centro de soporte\n${heading}\nCaso: ${number}\n\n${intro}\n\n${internal?'Responsable del caso':'Le atenderá'}: ${assignee}${email?`\nCorreo: ${email}`:''}\n\n${fields.map(([k,v])=>`${k}: ${v??'—'}`).join('\n')}\n${deadlines.length?`\n${internal?'Plazos de atención':'Seguimiento de su solicitud'}\n${deadlines.map(d=>`${d.title}: ${d.date}\n${d.explanation}`).join('\n\n')}\n${zoneLabel}. ${calendarNote}\n`:''}${notice?`\n${notice}\n`:''}\n${bodyTitle}\n${payload.body??''}\n${link?`\nVer caso y responder: ${link}\n`:''}\n${action}`;
 const html=`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media(max-width:480px){.mail-content{padding:22px 18px!important}.mail-header{padding:24px 20px!important}.mail-field{display:block!important;width:auto!important;padding:5px 0!important}.mail-value{padding-bottom:15px!important}}</style></head><body style="margin:0;background:#f3f6fb;font-family:Arial,Helvetica,sans-serif;color:#19324d"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 10px"><table role="presentation" width="640" cellspacing="0" cellpadding="0" style="width:100%;max-width:640px;background:#fff;border:1px solid #dce5ef;border-radius:14px;overflow:hidden"><tr><td class="mail-header" style="background:#042e72;padding:28px 30px;color:#fff;border-top:4px solid #f26938"><div style="font-size:25px;font-weight:bold;letter-spacing:2px;color:#fff">GENT<span style="color:#f26938">IA</span></div><div style="color:#99e8d6;font-size:10px;letter-spacing:1.8px;margin-top:6px">CENTRO DE SOPORTE</div><h1 style="font-size:23px;line-height:1.4;color:#fff;margin:24px 0 13px">${escapeHtml(heading)}</h1><div style="font-size:12px;color:#dbeafe">Número de caso <strong style="color:#fff">${escapeHtml(number)}</strong></div></td></tr><tr><td class="mail-content" style="padding:28px 30px"><p style="font-size:14px;line-height:1.7;margin:0 0 22px;color:#526c83">${escapeHtml(intro)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef8f5;border:1px solid #cbe6dd;border-radius:10px"><tr><td style="padding:18px 20px"><div style="font-size:11px;color:#25806b;letter-spacing:.6px;text-transform:uppercase;margin-bottom:8px">${internal?'Responsable del caso':'Le atenderá'}</div><div style="font-size:18px;font-weight:bold;color:#123b5b;line-height:1.4;overflow-wrap:anywhere">${escapeHtml(assignee)}</div>${email?`<div style="font-size:13px;color:#547b83;line-height:1.6;margin-top:5px;overflow-wrap:anywhere">${escapeHtml(email)}</div>`:''}</td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px;table-layout:fixed">${fields.map(([label,value])=>`<tr><td class="mail-field" width="33%" style="padding:10px 8px 10px 0;font-size:12px;color:#71869a;vertical-align:top">${escapeHtml(label)}</td><td class="mail-field mail-value" style="padding:10px 0;font-size:13px;color:#193a58;font-weight:bold;line-height:1.5;overflow-wrap:anywhere">${escapeHtml(value??'—')}</td></tr>`).join('')}</table>${deadlines.length?`<h2 style="font-size:17px;color:#163e60;margin:26px 0 13px">${internal?'Plazos de atención':'Seguimiento de su solicitud'}</h2>${deadlines.map(d=>`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #dce5ef;border-radius:9px;margin-bottom:12px"><tr><td style="padding:16px 18px"><div style="font-size:12px;font-weight:bold;color:#47738d;margin-bottom:7px">${escapeHtml(d.title)}</div><div style="font-size:15px;font-weight:bold;line-height:1.6;color:#153d62">${escapeHtml(d.date)}</div><p style="font-size:12px;line-height:1.65;color:#72879a;margin:8px 0 0">${escapeHtml(d.explanation)}</p></td></tr></table>`).join('')}<p style="font-size:11px;line-height:1.7;color:#73899d;margin:10px 0 22px"><strong>${escapeHtml(zoneLabel)}.</strong> ${calendarNote}</p>`:''}${notice?`<p style="background:#f1f7fc;border-left:3px solid #5e95c4;border-radius:4px;padding:15px 17px;font-size:13px;line-height:1.7;color:#456780;margin:20px 0">${escapeHtml(notice)}</p>`:''}<h2 style="font-size:15px;color:#163e60;margin:25px 0 10px">${bodyTitle}</h2><div style="white-space:pre-wrap;background:#f7f9fc;border:1px solid #e2eaf2;border-radius:8px;padding:17px;line-height:1.7;font-size:13px;color:#405e77;overflow-wrap:anywhere">${escapeHtml(payload.body??'')}</div>${link?`<p style="margin:27px 0 18px;text-align:center"><a href="${escapeHtml(link)}" style="display:inline-block;background:#042e72;color:#fff;text-decoration:none;padding:13px 22px;border-radius:7px;font-size:13px;font-weight:bold">Ver caso y responder en Gentia</a></p>`:''}<p style="font-size:11px;line-height:1.7;color:#7b8fa1;margin:18px 0 0">${action}</p></td></tr><tr><td style="padding:17px 25px;background:#f5f8fc;border-top:1px solid #e2eaf2;text-align:center;color:#7b8fa1;font-size:10px;line-height:1.6">GENTIA · Centro de soporte<br>Un espacio para resolver, mejorar y avanzar.</td></tr></table></td></tr></table></body></html>`;
 return{subject,text,html};
}

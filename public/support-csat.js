import {bindSupportDateText, bindSupportText} from './support-i18n.js?v=20261228-support-i18n';
const labels={PENDIENTE:'Pendiente de envío',ENVIADA:'Enviada',RESPONDIDA:'Respondida',VENCIDA:'Vencida',ANULADA:'Anulada por reapertura',ERROR:'Error de envío',INCIERTO:'Envío sin confirmar'};
let version=0;
export async function loadCaseCsat({api,caseId,isCurrent}){
 const root=document.getElementById('caseCsat'),request=++version;root.hidden=false;root.replaceChildren();
 const text=(tag,value,translate=true)=>{const e=document.createElement(tag);if(translate)bindSupportText(e,value);else e.textContent=value;return e;};
 root.append(text('h3','Encuestas de satisfacción (CSAT)'),text('p','Consultando encuestas…'));
 try{const result=await api('csat-history',{id:caseId});if(request!==version||!isCurrent())return;root.replaceChildren(text('h3','Encuestas de satisfacción (CSAT)'));
  if(!result.surveys?.length){root.append(text('p','Aún no hay encuestas. Se enviará una al cambiar el caso a Resuelto.'));return;}
  const dated=(source,parameters,dates)=>{const e=document.createElement('p');bindSupportDateText(e,source,parameters,Object.fromEntries(Object.entries(dates).map(([key,value])=>[key,{value}])));return e;};
  for(const survey of result.surveys){const row=document.createElement('article');row.className='event';row.append(text('strong',labels[survey.status]||survey.status),dated('Resolución: {p0}',{},{p0:survey.resolved_at}));
   if(survey.score!=null)row.append(dated('Calificación: {p0} / 5 · {p1}',{p0:survey.score},{p1:survey.answered_at}));
   if(survey.comment)row.append(text('p',survey.comment,false));
   if(survey.sent_at)row.append(dated('Enviada: {p0} · Vence: {p1}',{},{p0:survey.sent_at,p1:survey.expires_at}));
   if(survey.reminder_sent_at)row.append(dated('Recordatorio enviado: {p0}',{},{p0:survey.reminder_sent_at}));
   if(survey.invalidated_at)row.append(dated('Enlace invalidado por reapertura: {p0}',{},{p0:survey.invalidated_at}));
   for(const delivery of survey.deliveries??[])if(delivery.error)row.append(text('p',(delivery.kind==='RECORDATORIO'?'Recordatorio: ':'Invitación: ')+delivery.error));
   root.append(row);
  }
 }catch{if(request===version&&isCurrent())root.replaceChildren(text('h3','Encuestas de satisfacción (CSAT)'),text('p','No fue posible consultar las encuestas. Actualice el detalle para reintentar.'));}
}

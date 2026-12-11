const labels={PENDIENTE:'Pendiente de envío',ENVIADA:'Enviada',RESPONDIDA:'Respondida',VENCIDA:'Vencida',ANULADA:'Anulada por reapertura',ERROR:'Error de envío',INCIERTO:'Envío sin confirmar'};
let version=0;
export async function loadCaseCsat({api,caseId,isCurrent}){
 const root=document.getElementById('caseCsat'),request=++version;root.hidden=false;root.replaceChildren();
 const text=(tag,value)=>{const e=document.createElement(tag);e.textContent=value;return e;};
 root.append(text('h3','Encuestas de satisfacción (CSAT)'),text('p','Consultando encuestas…'));
 try{const result=await api('csat-history',{id:caseId});if(request!==version||!isCurrent())return;root.replaceChildren(text('h3','Encuestas de satisfacción (CSAT)'));
  if(!result.surveys?.length){root.append(text('p','Aún no hay encuestas. Se enviará una al cambiar el caso a Resuelto.'));return;}
  const date=value=>new Date(value).toLocaleString('es-CR',{timeZone:'America/Costa_Rica'});
  for(const survey of result.surveys){const row=document.createElement('article');row.className='event';row.append(text('strong',labels[survey.status]||survey.status),text('p','Resolución: '+date(survey.resolved_at)));
   if(survey.score!=null)row.append(text('p','Calificación: '+survey.score+' / 5 · '+date(survey.answered_at)));
   if(survey.comment)row.append(text('p',survey.comment));
   if(survey.sent_at)row.append(text('p','Enviada: '+date(survey.sent_at)+' · Vence: '+date(survey.expires_at)));
   if(survey.reminder_sent_at)row.append(text('p','Recordatorio enviado: '+date(survey.reminder_sent_at)));
   if(survey.invalidated_at)row.append(text('p','Enlace invalidado por reapertura: '+date(survey.invalidated_at)));
   for(const delivery of survey.deliveries??[])if(delivery.error)row.append(text('p',(delivery.kind==='RECORDATORIO'?'Recordatorio: ':'Invitación: ')+delivery.error));
   root.append(row);
  }
 }catch{if(request===version&&isCurrent())root.replaceChildren(text('h3','Encuestas de satisfacción (CSAT)'),text('p','No fue posible consultar las encuestas. Actualice el detalle para reintentar.'));}
}

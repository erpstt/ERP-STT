export function createStatementConversation({api,localDateTime}){
 const dialog=document.getElementById('communicationDialog'),content=document.getElementById('communicationContent'),error=document.getElementById('communicationError');let version=0;
 const text=(tag,value,className)=>{const el=document.createElement(tag);el.textContent=value??'';if(className)el.className=className;return el;};
 const card=(title,metadata,body,reply=false)=>{const article=document.createElement('article');article.className='communication-message'+(reply?' is-reply':'');article.append(text('h3',title),text('p',metadata,'communication-meta'),text('pre',body,'communication-body'));return article;};
 function close(){version++;dialog.close();content.replaceChildren();error.textContent='';}
 document.getElementById('communicationClose').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 async function open(id){
  const request=++version;content.replaceChildren();error.textContent='';content.append(text('p','Cargando la conversación…'));dialog.showModal();
  try{const result=await api('thread',{communicationId:id});if(request!==version)return;content.replaceChildren();const original=result.original;
   content.append(card(original.subject||'Estado de cuenta enviado',`Para: ${original.recipient} · ${localDateTime(original.sent_at||original.created_at)} · Corte: ${original.cutoff} · Estado: ${original.status}`,original.body));
   content.append(text('h3',`Respuestas recibidas (${result.replies.length})`,'communication-replies-title'));
   if(!result.replies.length)content.append(text('p','Todavía no hay respuestas vinculadas a este envío. La recepción se actualiza automáticamente desde Gmail.','communication-meta'));
   for(const reply of result.replies){const entry=card(reply.subject||'Respuesta del cliente',`${reply.sender_name?reply.sender_name+' · ':''}${reply.sender} · Recibido: ${localDateTime(reply.received_at)}`,reply.body,true);
    if(reply.attachments?.length){entry.append(text('p','Adjuntos del correo (consúltelos en Gmail): '+reply.attachments.map(file=>file.name).join(', '),'communication-meta'));}
    content.append(entry);
   }
  }catch(cause){if(request===version){content.replaceChildren();error.textContent=cause.message||'No fue posible cargar la conversación.';}}
 }
 document.getElementById('history').addEventListener('click',event=>{const button=event.target.closest('[data-communication]');if(button)void open(button.dataset.communication);});
 return{open,close};
}

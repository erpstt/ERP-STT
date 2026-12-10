export function createStatementConversation({api,localDateTime}){
 const dialog=document.getElementById('communicationDialog'),content=document.getElementById('communicationContent'),error=document.getElementById('communicationError');let version=0;
 const text=(tag,value,className)=>{const el=document.createElement(tag);el.textContent=value??'';if(className)el.className=className;return el;};
 const card=(title,metadata,body,reply=false)=>{const article=document.createElement('article');article.className='communication-message'+(reply?' is-reply':'');article.append(text('h3',title),text('p',metadata,'communication-meta'),text('pre',body,'communication-body'));return article;};
 function close(){version++;dialog.close();content.replaceChildren();error.textContent='';}
 document.getElementById('communicationClose').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 async function open(id){
  const request=++version;content.replaceChildren();error.textContent='';content.append(text('p','Cargando la conversación…'));dialog.showModal();
  try{const result=await api('thread',{communicationId:id});if(request!==version)return;content.replaceChildren();const original=result.original;
   const sent=card(original.subject||'Correo enviado',`Para: ${original.recipient}${original.cc?' \u00b7 CC Cobros: '+original.cc:''} · ${original.sent_at?'Enviado':'Registrado'}: ${localDateTime(original.sent_at||original.created_at)}${original.cutoff?' · Corte: '+original.cutoff:''} · Estado: ${original.status}`,original.body);content.append(sent);
   for(const file of original.files??[]){
    const row=document.createElement('div');row.className='communication-file';sent.append(row);
    if(file.inline){const image=document.createElement('img');image.alt=file.name;image.className='communication-inline-image';row.append(image);
     try{const data=await api('mail-file',{communicationId:id,index:file.index});if(request!==version)return;if(/^data:image\/(png|jpeg|gif|webp);base64,/.test(data.data))image.src=data.data;}catch{row.append(text('p','No fue posible cargar esta imagen.','communication-meta'));}
    }else{const button=document.createElement('button');button.type='button';button.className='communication-open';button.textContent='Descargar '+file.name;button.onclick=async()=>{button.disabled=true;try{const data=await api('mail-file',{communicationId:id,index:file.index});if(request!==version)return;const a=document.createElement('a');a.href=data.data;a.download=data.name;a.click();}catch{error.textContent='No fue posible descargar el adjunto.';}finally{button.disabled=false;}};row.append(button);}
   }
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

const mimeByExtension={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',txt:'text/plain',csv:'text/csv'};
export function createCustomerEmailComposer({api,onQueued}){
 const $=id=>document.getElementById(id),dialog=$('customerEmailDialog');let context=null,files=[],requestId=null,busy=false,reading=false;
 const error=value=>{$('customerEmailError').textContent=value;};
 function renderFiles(){
  const list=$('customerEmailFiles');list.replaceChildren();
  files.forEach((file,index)=>{const row=document.createElement('div');row.className='customer-email-file';
   if(file.inline){const img=document.createElement('img');img.src=file.data;img.alt=file.name;row.append(img);}
   const detail=document.createElement('div'),name=document.createElement('strong'),kind=document.createElement('small');name.textContent=file.name;kind.textContent=`${file.inline?'Imagen dentro del mensaje':'Adjunto'} · ${(file.size/1024).toLocaleString('es-CR',{maximumFractionDigits:0})} KB`;detail.append(name,kind);const remove=document.createElement('button');remove.type='button';remove.textContent='Quitar';remove.disabled=busy;remove.onclick=()=>{files.splice(index,1);renderFiles();};row.append(detail,remove);list.append(row);
  });$('customerEmailFilesTotal').textContent=`${files.length} de 6 archivos · ${(files.reduce((sum,f)=>sum+f.size,0)/1024/1024).toLocaleString('es-CR',{maximumFractionDigits:2})} de 10 MB`;
 }
 async function choose(event,inline){
  const selected=Array.from(event.target.files??[]);event.target.value='';if(busy||reading)return;reading=true;$('customerEmailSubmit').disabled=true;error('');
  const additions=[];
  try{if(files.length+selected.length>6)throw Error('Puede agregar hasta seis archivos en total.');
   if(inline&&files.filter(f=>f.inline).length+selected.length>3)throw Error('Puede insertar hasta tres imágenes.');
   let total=files.reduce((sum,f)=>sum+f.size,0);
   for(const file of selected){const ext=file.name.split('.').pop().toLowerCase(),mime=Object.hasOwn(mimeByExtension,ext)?mimeByExtension[ext]:null;if(!mime||inline&&!mime.startsWith('image/'))throw Error('Seleccione PDF, Word, Excel, TXT, CSV o imágenes PNG, JPG, GIF y WEBP.');if(!file.size||file.size>5*1024*1024)throw Error('Cada archivo debe tener contenido y pesar como máximo 5 MB.');total+=file.size;if(total>10*1024*1024)throw Error('El total de adjuntos e imágenes supera 10 MB.');const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('No fue posible leer el archivo.'));reader.readAsDataURL(file);});additions.push({name:file.name,mime,size:file.size,inline,data:`data:${mime};base64,${data.slice(data.indexOf(',')+1)}`});}
   files.push(...additions);renderFiles();
  }catch(cause){error(cause.message);}finally{reading=false;$('customerEmailSubmit').disabled=busy;}
 }
 $('customerEmailAttachments').onchange=event=>void choose(event,false);$('customerEmailImages').onchange=event=>void choose(event,true);
 function close(){if(!busy&&!reading)dialog.close();}
 $('customerEmailCancel').onclick=close;$('customerEmailClose').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 $('customerEmailForm').onsubmit=async event=>{
  event.preventDefault();if(busy||reading||!context?.allowed)return;error('');
  const subject=$('customerEmailSubject').value.trim(),body=$('customerEmailBody').value.trim();if(subject.length<3||body.length<2){error('Escriba el asunto y el mensaje antes de enviar.');return;}
  requestId??=crypto.randomUUID();busy=true;dialog.querySelectorAll('input,textarea,button').forEach(el=>el.disabled=true);$('customerEmailSubmit').textContent='Registrando envío…';
  try{const result=await api('email-send',{subject,body,files,requestId});dialog.close();files=[];requestId=null;$('customerEmailSubject').value='';$('customerEmailBody').value='';renderFiles();await onQueued(result);}
  catch(cause){error(cause.message||'No se pudo confirmar el envío. Consulte el historial antes de reintentar.');}
  finally{busy=false;dialog.querySelectorAll('input,textarea,button').forEach(el=>el.disabled=false);$('customerEmailSubmit').textContent='Enviar correo';renderFiles();}
 };
 return{open(options){if(busy||!options?.allowed)return;context=options;$('customerEmailRecipient').textContent=options.email;$('customerEmailCc').textContent=options.cc?'CC Cobros: '+options.cc:'';$('customerEmailCc').hidden=!options.cc;$('customerEmailCustomer').textContent=options.name;error('');renderFiles();dialog.showModal();$('customerEmailSubject').focus();}};
}

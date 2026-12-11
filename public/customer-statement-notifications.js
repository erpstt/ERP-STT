import {createCustomerEmailComposer} from './customer-email-composer.js?v=20261210-currency-summary-2';
import {createStatementConversation} from './statement-conversation.js?v=20261210-currency-summary-2';
import {statementToday,validStatementCutoff} from './statement-cutoff.js?v=20261202-local-cutoff';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search),rawId=params.get('id');
// Validate the customer identity before reading credentials or requesting data.
const id=params.getAll('id').length===1&&rawId?.length<=16&&/^[1-9][0-9]*$/.test(rawId)&&Number.isSafeInteger(Number(rawId))?rawId:null;
const invalidIdMessage='El identificador del cliente no es válido. Abra el estado de cuenta desde la ficha del cliente.';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>Number(v||0).toLocaleString('es-CR',{minimumFractionDigits:2,maximumFractionDigits:2});
const currencyBalances=s=>(s.currency_groups?.length?s.currency_groups:[s]).map(g=>money(g.saldo_total)+' '+(g.moneda==='VARIAS'?'':g.moneda)).join(' / ');
const localDateTime=value=>value?new Date(value).toLocaleString('es-CR',{timeZone:'America/Costa_Rica'}):'';
const pending=status=>['PENDIENTE','ENVIANDO'].includes(status);
const statusNames={PENDIENTE:'En cola',ENVIANDO:'Enviando',ENVIADO:'Enviado',ERROR:'Error de envío',ERROR_SIN_CORREO:'Correo no válido',INCIERTO:'Por verificar',CANCELADO:'Cancelado'};
let data,requestId,busy=false,poll,tracked=null,loadVersion=0,cutoffNotice='';
async function api(action,body={}){
 if(id===null)throw Error(invalidIdMessage);
 let r;try{r=await fetch(`/api/entities/customers/${encodeURIComponent(id)}/statement/${action}`,{method:'POST',headers:{Authorization:`Bearer ${localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token')}`,'X-Device-Token':localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token')||'','Content-Type':'application/json'},body:JSON.stringify({cutoff:$('cutoff').value,subsidiaryId:params.get('subsidiaryId'),...body}),...(globalThis.AbortSignal?.timeout?{signal:AbortSignal.timeout(30000)}:{})});}catch{throw Error('No fue posible conectar con el servidor. Intente nuevamente.');}
 const d=await r.json();if(!r.ok)throw Object.assign(Error(d?.error?.message||'No fue posible procesar el estado de cuenta.'),{status:r.status});return d;
}
createStatementConversation({api,localDateTime});
const collectionsCopy=s=>{const email=String(s?.cobros_correo||'').trim();return String(s?.email||'').split(/[;,]/).some(value=>value.trim().toLowerCase()===email.toLowerCase())?'':email;};
const personalEmail=createCustomerEmailComposer({api,onQueued:async result=>{tracked={...result,kind:'CORREO_CLIENTE'};deliveryFeedback(tracked);try{await load();}catch{message('El correo quedo registrado. Actualice el historial para consultar su estado.');}}});
$('composeEmail').onclick=()=>personalEmail.open({allowed:data?.access?.canSend===true&&data?.transport?.enabled===true,email:data?.statement?.email||'',cc:collectionsCopy(data?.statement),name:data?.statement?.cliente_nombre||''});
function message(text,kind='info'){$('message').textContent=text;$('message').dataset.kind=kind;}
function deliveryFeedback(record){
 const recipient=record.destinatario||tracked?.recipient||data?.statement?.email||'el correo registrado del cliente';
 const texts={
  PENDIENTE:['info',`Envío registrado. El estado de cuenta está en cola para preparar el PDF y enviar el correo.\nDestinatario: ${recipient}. Actualizaremos el resultado en esta pantalla.`],
  ENVIANDO:['info',`Enviando el estado de cuenta a ${recipient}.\nEl PDF se está procesando y el resultado se actualizará automáticamente.`],
  ENVIADO:['success',`Estado de cuenta enviado.\nEl servidor de correo aceptó el mensaje para ${recipient}.${record.enviado_at?' Fecha: '+localDateTime(record.enviado_at)+'.':''}`],
  ERROR:['error',`No fue posible enviar el estado de cuenta.\n${record.ultimo_error||'Revise el detalle en el historial o comuníquese con Soporte.'}`],
  ERROR_SIN_CORREO:['error','No se envió el estado de cuenta: el cliente no tiene un correo válido. Actualice el correo en su ficha y registre un nuevo envío.'],
  INCIERTO:['warning',`No fue posible confirmar el resultado del envío a ${recipient}.\n${record.ultimo_error?record.ultimo_error+'\n':''}Revise el historial y el servidor de correo antes de reenviar para evitar duplicados.`],
  CANCELADO:['warning',`El envío del estado de cuenta fue cancelado.\n${record.ultimo_error||'Revise el correo y la asignación del cliente a la filial.'}`]
 };
 const [kind,text]=texts[record.estado]||['info','Consulte el historial para conocer el resultado del envío.'];message(record.kind==='CORREO_CLIENTE'?text.replace(/Estado de cuenta/g,'Correo electr\u00f3nico').replace(/estado de cuenta/g,'correo electr\u00f3nico').replace(/preparar el PDF/g,'preparar el mensaje').replace(/El PDF se est\u00e1 procesando/g,'El mensaje y los archivos se est\u00e1n preparando'):text,kind);
}
async function load(){
 const version=++loadVersion,cutoff=$('cutoff').value;clearTimeout(poll);data=null;$('pdf').disabled=true;$('compose').disabled=true;$('composeEmail').disabled=true;
 const today=statementToday();$('cutoff').max=today;
 if(!validStatementCutoff(cutoff,today))throw Error('Seleccione una fecha de corte válida, igual o anterior al '+today.split('-').reverse().join('/')+' (fecha de Costa Rica).');
 const result=await api('get');if(version!==loadVersion||cutoff!==$('cutoff').value)return;data=result;const s=data.statement,history=data.history||[];
 if(!tracked)message(cutoffNotice,cutoffNotice?'warning':'info');
 $('name').textContent=s.cliente_nombre;$('email').textContent=`Correo: ${s.email||'Sin correo registrado'}`;$('balance').textContent=`Saldo neto por moneda: ${currencyBalances(s)}`;
 const groups=s.currency_groups??[];let help=$('currencyModeHelp');if(!help){help=document.createElement('p');help.id='currencyModeHelp';help.className='help';$('balance').after(help);}help.textContent=s.currencyMode==='ORIGINAL'?(groups.length===1?'Moneda original de los documentos: '+groups[0].moneda+'. Este cliente no tiene documentos pendientes en otras monedas para esta subsidiaria y fecha de corte.':'Moneda original: el PDF y el correo presentan documentos, anticipos y saldo neto por cada moneda, sin convertir ni sumar monedas distintas.'):'Actualice el estado de cuenta para consultar los importes por moneda original.';
 $('transport').textContent=data.transport.enabled?'Correo disponible. Los envíos manuales utilizan la plantilla «Envío de Estado de Cuenta» de esta filial o, si aún no está personalizada, el formato estándar de Configuración.':'Envío desactivado: pendiente de configurar el SMTP y el remitente. Puede descargar el PDF y consultar el historial.';
 if(tracked){const current=history.find(item=>item.id===tracked.id);if(current){tracked={...tracked,...current};}deliveryFeedback(tracked);}
 $('pdf').disabled=data.access?.canDownload!==true;$('compose').disabled=data.access?.canSend!==true||!data.transport.enabled||!(s.has_pending??(Number(s.saldo_total)>0))||!!(tracked?.id&&pending(tracked.estado));
 $('composeEmail').disabled=data.access?.canSend!==true||!data.transport.enabled;
 $('history').innerHTML=history.map(l=>`<tr><td>${esc(localDateTime(l.created_at))}</td><td><strong>${l.kind==='CORREO_CLIENTE'?'Correo electr\u00f3nico':'Estado de cuenta'}</strong><small class="communication-last-reply">${esc(l.subject||'')}</small></td><td>${esc(l.fecha_corte||'\u2014')}</td><td>${esc(l.destinatario)}${l.cc?`<small class="communication-last-reply">CC Cobros: ${esc(l.cc)}</small>`:''}</td><td><span class="delivery-badge" data-status="${Object.hasOwn(statusNames,l.estado)?l.estado:'UNKNOWN'}">${esc(statusNames[l.estado]||l.estado)}</span></td><td>${esc(l.enviado_at?localDateTime(l.enviado_at):l.ultimo_error|| (pending(l.estado)?'En proceso; se actualizará automáticamente.':''))}</td><td><button type="button" data-communication="${esc(l.id)}" class="communication-open">${Number(l.reply_count)>0?'Ver respuestas ('+esc(l.reply_count)+')':'Ver envío'}</button>${l.last_reply_at?`<small class="communication-last-reply">Última respuesta: ${esc(localDateTime(l.last_reply_at))}</small>`:''}</td></tr>`).join('')||'<tr><td colspan="7">No hay comunicaciones registradas.</td></tr>';
 const reception=data.reception;const sync=$('replySync');sync.textContent=!reception?'':!reception.configured?'La recepción de respuestas requiere acceso IMAP a la cuenta Gmail que envía los estados.':!reception.enabled?'La recepción de respuestas está desactivada.':reception.error?reception.error:reception.last_success?'Recepción de Gmail activa. Última sincronización: '+localDateTime(reception.last_success):'Recepción de Gmail preparada; pendiente de la primera sincronización.';
 if(reception?.enabled)poll=setTimeout(()=>load().catch(error=>message(error.message,'error')),60000);
 if(data.transport.enabled&&(pending(tracked?.estado)||history.some(l=>pending(l.estado))))poll=setTimeout(()=>load().catch(error=>message(error.message,'error')),3000);
}
if(id===null){
 message(invalidIdMessage,'error');for(const control of['refresh','pdf','compose','composeEmail','cutoff','note','confirmSend'])$(control).disabled=true;
 $('sendForm').onsubmit=e=>{e.preventDefault();message(invalidIdMessage,'error');};
}else{
 const localDate=statementToday(),requested=params.get('cutoff');
 const adjusted=requested&&validStatementCutoff(requested,requested)&&requested>localDate;
 $('cutoff').value=adjusted?localDate:requested||localDate;$('cutoff').max=localDate;
 if(adjusted)cutoffNotice='El reporte tenía una fecha de corte futura ('+requested.split('-').reverse().join('/')+'). Se cargó el estado de cuenta al '+localDate.split('-').reverse().join('/')+', fecha actual de Costa Rica. Revise este corte antes de enviar.';
 $('refresh').onclick=()=>load().catch(error=>message(error.message,'error'));
 $('cutoff').onchange=()=>{++loadVersion;clearTimeout(poll);data=null;tracked=null;cutoffNotice='';message('Pulse Actualizar para consultar el estado de cuenta con la fecha seleccionada.');$('compose').disabled=true;$('pdf').disabled=true;};
 $('compose').onclick=()=>{if(data?.access?.canSend!==true||busy||tracked?.id&&pending(tracked.estado))return;requestId=crypto.randomUUID();$('recipient').textContent=data.statement.email||'Sin correo: actualice el perfil del cliente.';const cc=collectionsCopy(data.statement);$('statementCopy').textContent=cc?'CC Cobros: '+cc:'';$('statementCopy').hidden=!cc;$('sendSummary').textContent=`Corte ${data.statement.fecha_corte} · ${currencyBalances(data.statement)}. Se adjuntará el PDF con los documentos separados por su moneda original.`;$('sendError').textContent='';$('note').value='';$('confirmation').showModal();};
 $('cancel').onclick=()=>{if(!busy)$('confirmation').close();};$('confirmation').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 $('sendForm').onsubmit=async event=>{
  event.preventDefault();if(busy||data?.access?.canSend!==true)return;busy=true;$('confirmSend').disabled=true;$('cancel').disabled=true;$('confirmSend').textContent='Registrando envío…';$('sendError').textContent='';
  try{const result=await api('send',{note:$('note').value,requestId});tracked={id:result.id||null,estado:result.estado,recipient:data?.statement?.email};$('confirmation').close();deliveryFeedback(tracked);$('message').scrollIntoView?.({block:'nearest',behavior:'smooth'});try{await load();}catch{message('Envío registrado, pero no se pudo actualizar su estado. Pulse Actualizar para consultar el resultado en el historial.','warning');}}
  catch(error){$('sendError').textContent=!error.status||error.status>=500?error.message+' No se pudo confirmar el registro del envío. Puede volver a confirmar con esta misma ventana; se conservará la referencia para evitar duplicados.':error.message;}
  finally{busy=false;$('confirmSend').disabled=false;$('cancel').disabled=false;$('confirmSend').textContent='Confirmar envío';}
 };
 $('pdf').onclick=async()=>{if(data?.access?.canDownload!==true)return;$('pdf').disabled=true;try{const d=await api('pdf'),bytes=Uint8Array.from(atob(d.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),a=document.createElement('a');a.href=url;a.download=d.fileName;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(error){message(error.message,'error');}finally{$('pdf').disabled=data?.access?.canDownload!==true;}};
 try{await load();if(!adjusted&&params.get('compose')==='1'&&!$('compose').disabled)$('compose').click();}catch(error){message(error.message,'error');}
 addEventListener('pagehide',()=>{++loadVersion;clearTimeout(poll);});
}

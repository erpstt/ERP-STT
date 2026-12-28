import {supportLocale, bindSupportText} from './support-i18n.js?v=20261228-support-i18n';
import {createQualityTargets} from './support-quality-targets.js?v=20261228-support-i18n';
export function createQualityReports({headers}){
 const $=id=>document.getElementById(id),targetsForm=createQualityTargets();let revision='',requestId=null,busy=false;
 const currentMonth=()=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Costa_Rica',year:'numeric',month:'2-digit'}).formatToParts(new Date());return parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value;};
 const message=text=>{bindSupportText($('qualityMessage'),text);};
 async function call(action,payload={}){const response=await fetch(`/api/support/quality/${action}`,{method:'POST',headers:headers(),body:JSON.stringify(payload)});const data=await response.json();if(!response.ok)throw Error(data?.error?.message||data?.error||'No fue posible completar la operación.');return data;}
 async function load(){
  try{const data=await call('settings');revision=data.settings.updated_at;targetsForm.load(data.settings.targets);$('qualityEmail').value=data.settings.recipient;$('qualityEnabled').checked=data.settings.enabled;$('qualityMonth').value=currentMonth();
   bindSupportText($('qualitySmtp'),data.smtpEnabled?'El correo se envía mediante el servicio SMTP de GENTIA.':'SMTP no está configurado. Puede descargar el PDF; los envíos requieren configurar el correo del servidor.');
   const tbody=$('qualityHistory');tbody.replaceChildren();
   for(const row of data.history){const tr=document.createElement('tr');for(const value of [String(row.month).slice(0,7),row.recipient,row.status,new Intl.DateTimeFormat(supportLocale(),{dateStyle:'short',timeStyle:'short',timeZone:'America/Costa_Rica'}).format(new Date(row.created_at)),row.error||'']){const td=document.createElement('td');td.textContent=value;tr.append(td);}tbody.append(tr);}
   if(!data.history.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;bindSupportText(td,'Todavía no hay envíos registrados.');tr.append(td);tbody.append(tr);}
  }catch(error){message(error.message);}
 }
 async function run(task){if(busy)return;busy=true;document.querySelectorAll('[data-quality-button]').forEach(el=>el.disabled=true);try{await task();}catch(error){message(error.message);}finally{busy=false;document.querySelectorAll('[data-quality-button]').forEach(el=>el.disabled=false);}}
 $('qualitySave').onclick=()=>run(async()=>{if(!$('qualityEmail').reportValidity())return;await call('save',{recipient:$('qualityEmail').value.trim(),enabled:$('qualityEnabled').checked,targets:targetsForm.read(),updated_at:revision});await load();message('Configuración del informe guardada.');});
 $('qualitySend').onclick=()=>run(async()=>{requestId??=crypto.randomUUID();const result=await call('send',{month:$('qualityMonth').value,request_id:requestId});requestId=null;await load();message(`Informe registrado para ${result.recipient}. Estado: ${result.status}. Actualice el historial para confirmar la aceptación del correo.`);});
 $('qualityDownload').onclick=()=>run(async()=>{const response=await fetch(`/api/support/quality/pdf?month=${encodeURIComponent($('qualityMonth').value)}`,{headers:headers()});if(!response.ok){const data=await response.json();throw Error(data?.error?.message||'No fue posible generar el informe.');}const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download=`GENTIA-Calidad-Soporte-${$('qualityMonth').value}.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);message('PDF generado con los datos al momento de la consulta.');});
 $('qualityRefresh').onclick=()=>run(load);
 return{load};
}

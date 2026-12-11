const $=id=>document.getElementById(id),match=location.pathname.match(/^\/encuesta\/([a-f0-9]{64})\/?$/),token=match?.[1];
const selected=new URLSearchParams(location.search).get('nota');let busy=false;
const messages={RESPONDIDA:'Gracias, su respuesta ya fue registrada',VENCIDA:'El enlace de esta encuesta ha vencido. Gracias por su interés en compartir su opinión.',ANULADA:'Esta encuesta fue anulada porque el caso se reabrió. Al resolverse nuevamente recibirá una nueva invitación.',NO_DISPONIBLE:'Este enlace no está disponible. Revise que corresponda al correo de invitación recibido.'};
function status(result){$('surveyForm').hidden=true;$('surveyDetails').hidden=true;$('surveyRetry').hidden=true;$('surveyStatus').textContent=messages[result]||messages.NO_DISPONIBLE;$('surveyStatus').className=result==='RESPONDIDA'?'is-success':'';}
async function call(action,extra={}){const response=await fetch('/api/public/support-survey',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,token,...extra})});const result=await response.json();if(!response.ok)throw Error(result.error?.message||result.error||'No fue posible guardar su respuesta. Intente nuevamente.');return result;}
async function load(){
 if(!token){status('NO_DISPONIBLE');return;}$('surveyRetry').hidden=true;$('surveyStatus').textContent='Consultando su encuesta…';
 try{const result=await call('read');if(result.status!=='ENVIADA'){status(result.status);return;}
  const date=value=>new Intl.DateTimeFormat('es-CR',{dateStyle:'long',timeStyle:'short',timeZone:result.timezone||'America/Costa_Rica'}).format(new Date(value));
  $('surveyStatus').textContent='';$('surveyNumber').textContent=result.number;$('surveyTitle').textContent=result.title;$('surveyOwner').textContent='Responsable: '+result.assignee;$('surveyResolved').textContent='Resuelto: '+date(result.resolved_at);$('surveyExpiry').textContent='Este enlace vence el '+date(result.expires_at)+'.';$('surveyDetails').hidden=false;$('surveyForm').hidden=false;
  if(/^[1-5]$/.test(selected||''))document.querySelector(`input[name=score][value="${selected}"]`).checked=true;
 }catch(error){$('surveyStatus').textContent=error.message;$('surveyRetry').hidden=false;}
}
$('surveyRetry').onclick=()=>void load();$('surveyComment').oninput=()=>{$('surveyCount').textContent=$('surveyComment').value.length+' / 500 caracteres';};
$('surveyForm').onsubmit=async event=>{event.preventDefault();if(busy||!$('surveyForm').reportValidity())return;const score=Number(document.querySelector('input[name=score]:checked')?.value);if(!Number.isInteger(score)||score<1||score>5)return;
 busy=true;$('surveyError').textContent='';$('surveyConfirm').disabled=true;$('surveyConfirm').textContent='Guardando…';
 try{const result=await call('submit',{score,comment:$('surveyComment').value});status(result.status);}catch(error){$('surveyError').textContent=error.message;}finally{busy=false;$('surveyConfirm').disabled=false;$('surveyConfirm').textContent='Confirmar';}
};
void load();

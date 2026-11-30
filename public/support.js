const $=id=>document.getElementById(id);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={NUEVO:'Nuevo',EN_PROCESO:'En proceso',ESPERANDO_USUARIO:'Esperando al solicitante',RESUELTO:'Resuelto',ALTA:'Alta',MEDIA:'Media',BAJA:'Baja'};
const date=value=>new Intl.DateTimeFormat('es-CR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
const badge=value=>`<span class="badge ${escape(value)}">${escape(labels[value]||value)}</span>`;
const state={options:null,tab:new URLSearchParams(location.search).get('view')==='catalogs'?'catalogs':'inbox',offset:0,detail:null,catalogId:null,createId:null,replyId:null,busy:false};
const headers=()=>({Authorization:`Bearer ${localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token')||''}`,'X-Device-Token':localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token')||'','Content-Type':'application/json'});
async function api(action,payload={}){const response=await fetch(`/api/support/${action}`,{method:'POST',headers:headers(),body:JSON.stringify(payload)});let data;try{data=await response.json();}catch{throw Error('No fue posible procesar la respuesta del servidor.');}if(!response.ok)throw Error(data?.error?.message||data?.error||'No fue posible procesar la solicitud.');return data;}
function message(text='',error=false){$('message').textContent=text;$('message').classList.toggle('error',error);}
async function run(fn,target='message'){
 if(state.busy)return;state.busy=true;document.body.setAttribute('aria-busy','true');
 const buttons=[...document.querySelectorAll('button')].map(b=>[b,b.disabled]);for(const[b]of buttons)b.disabled=true;
 try{$(target).textContent='';await fn();}catch(e){$(target).textContent=e.message;if(target==='message')$('message').classList.add('error');}
 finally{state.busy=false;document.body.removeAttribute('aria-busy');for(const[b,disabled]of buttons)if(b.isConnected)b.disabled=disabled;$('newCase').disabled=!state.options;updatePagination();}
}
function options(select,items,placeholder='Seleccione una opción'){select.innerHTML=`<option value="">${escape(placeholder)}</option>`+items.map(x=>`<option value="${escape(x.id)}">${escape(x.name)}${x.code?` (${escape(x.code)})`:''}</option>`).join('');}
async function loadOptions(){state.options=await api('options');$('newCase').disabled=false;renderCatalogs();}
function updatePagination(){if(!state.options)return;$('prev').disabled=state.busy||state.offset===0;$('next').disabled=state.busy||Number($('rows').dataset.count)<50;}
async function loadCases(){
 const data=await api('list',{scope:state.tab,offset:state.offset,search:$('search').value,status:$('statusFilter').value,priority:$('priorityFilter').value});
 for(const [id,key]of[['openCount','open'],['progressCount','progress'],['resolvedCount','resolved']])$(id).textContent=data.counts[key];
 $('rows').dataset.count=data.cases.length;
 $('rows').innerHTML=data.cases.map(c=>`<tr><td><strong>${escape(c.number)}</strong>${escape(c.subject)}<small>${escape(c.category_name)}</small></td><td>${escape(c.subsidiary_name)}<small>${escape(c.requester_name)}</small></td><td>${badge(c.priority)}</td><td>${badge(c.status)}</td><td>${escape(date(c.updated_at))}</td><td><button class="outline" data-case="${escape(c.id)}">Ver caso</button></td></tr>`).join('')||'<tr><td colspan="6" class="empty">No hay casos que coincidan con estos filtros.</td></tr>';
 $('pageLabel').textContent=data.cases.length?`${state.offset+1}–${state.offset+data.cases.length} · Hasta 50 casos por página`:'Sin casos';updatePagination();
}
async function changeTab(tab){state.tab=tab;state.offset=0;document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));$('casesView').hidden=tab==='catalogs';$('catalogsView').hidden=tab!=='catalogs';$('listTitle').textContent=tab==='mine'?'Mis casos':'Bandeja de soporte';if(tab==='catalogs')await loadOptions();else await loadCases();}
function renderCatalogs(){if(!state.options)return;for(const[kind,id]of[['area','areas'],['category','categories']])$(id).innerHTML=state.options.catalogs.filter(c=>c.kind===kind).map(c=>`<div class="catalog-row"><div>${escape(c.name)}<small>${escape(c.code)} · ${c.active?'Activo':'Inactivo'}</small></div><button class="outline" data-edit-catalog="${escape(c.id)}">Editar</button></div>`).join('');}
function startCreate(){
 $('createForm').reset();state.createId=crypto.randomUUID();$('createError').textContent='';$('createFileNames').textContent='';
 options($('company'),state.options.subsidiaries,'Seleccione una sociedad');
 options($('area'),state.options.catalogs.filter(c=>c.kind==='area'&&c.active));options($('category'),state.options.catalogs.filter(c=>c.kind==='category'&&c.active));
 $('requester').value=state.options.user.name;$('requesterEmail').value=state.options.user.email;$('country').value='';
 $('createDialog').showModal();
}
const mime={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',txt:'text/plain',csv:'text/csv'};
function checkFiles(input){const files=[...input.files];if(files.length>3)throw Error('Puede adjuntar hasta tres archivos.');for(const file of files){if(file.size<1||file.size>5*1024*1024)throw Error(`${file.name}: el archivo debe tener contenido y no superar 5 MB.`);if(!mime[file.name.split('.').pop().toLowerCase()])throw Error(`${file.name}: formato no permitido.`);}return files;}
async function readFiles(input){return Promise.all(checkFiles(input).map(async file=>({name:file.name,size:file.size,data:`data:${mime[file.name.split('.').pop().toLowerCase()]};base64,${await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('No fue posible leer el adjunto.'));reader.readAsDataURL(file);})}`})));}
function filesHtml(files){return files.map(f=>`<button class="outline" type="button" data-file="${escape(f.id)}">↓ ${escape(f.name)} · ${(f.size/1024).toFixed(0)} KB</button>`).join('');}
async function openCase(id){
 const data=await api('get',{id});state.detail=data;state.replyId=crypto.randomUUID();const c=data.case;
 $('caseNumber').textContent=c.number;$('caseSubject').textContent=c.subject;$('caseDescription').textContent=c.description;
 const fields=[['Estado',badge(c.status)],['Prioridad',badge(c.priority)],['Sociedad',escape(c.subsidiary_name)],['País',escape(c.country_name)],['Área',escape(c.area_name)],['Categoría',escape(c.category_name)],['Solicitante',escape(c.requester_name)],['Correo',escape(c.requester_email)],['Responsable',escape(c.assignee_email)],['Creado',escape(date(c.created_at))],['Actualizado',escape(date(c.updated_at))]];
 $('caseSummary').innerHTML=fields.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
 $('caseFiles').innerHTML=filesHtml(data.attachments.filter(f=>!f.message_id));
 $('timeline').innerHTML=`<article class="event"><div class="event-head"><strong>${escape(c.requester_name)}</strong><time>${escape(date(c.created_at))}</time></div><p>Creó el caso de soporte.</p>${badge('NUEVO')}</article>`+data.messages.map(m=>`<article class="event"><div class="event-head"><strong>${escape(m.author_name)}</strong><time>${escape(date(m.created_at))}</time></div><p>${escape(m.body)}</p><small>${escape(labels[m.old_status])} → ${escape(labels[m.new_status])}</small><div class="files">${filesHtml(data.attachments.filter(f=>String(f.message_id)===String(m.id)))}</div></article>`).join('');
 $('replyForm').reset();$('replyError').textContent='';$('replyFileNames').textContent='';$('replyStatus').value=c.status==='ESPERANDO_USUARIO'?'ESPERANDO_USUARIO':'EN_PROCESO';$('replyTitle').textContent=c.status==='RESUELTO'?'Responder o reabrir el caso':'Responder al caso';
 $('mailLog').innerHTML=data.notifications.map(j=>`<p>${escape(j.kind==='SOLICITANTE'?'Solicitante':'Responsable')} · ${escape(j.recipient)} · <strong>${escape(j.status)}</strong>${j.error?`<br>${escape(j.error)}`:''}</p>`).join('')||'<p>No hay avisos registrados.</p>';
 if(!state.options.transport.enabled)$('mailLog').insertAdjacentHTML('afterbegin','<p>El envío de correo está desactivado en el servidor. Los avisos permanecerán pendientes.</p>');
 if(!$('detailDialog').open)$('detailDialog').showModal();
}
function editCatalog(id){const c=state.options.catalogs.find(x=>String(x.id)===String(id));state.catalogId=c?.id??null;$('catalogForm').reset();$('catalogError').textContent='';$('catalogKind').disabled=!!c;$('catalogKind').value=c?.kind??'area';$('catalogCode').value=c?.code??'';$('catalogName').value=c?.name??'';$('catalogActive').checked=c?.active??true;$('catalogTitle').textContent=c?'Editar elemento':'Agregar elemento';$('catalogDialog').showModal();}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!state.busy)b.closest('dialog').close();});
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('cancel',e=>{if(state.busy)e.preventDefault();}));
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>run(()=>changeTab(b.dataset.tab)));
$('newCase').onclick=startCreate;
$('company').onchange=()=>{$('country').value=state.options.subsidiaries.find(c=>String(c.id)===$('company').value)?.country||'';};
$('filters').onsubmit=e=>{e.preventDefault();state.offset=0;void run(loadCases);};
$('refresh').onclick=()=>run(loadCases);$('prev').onclick=()=>run(async()=>{state.offset=Math.max(0,state.offset-50);await loadCases();});$('next').onclick=()=>run(async()=>{state.offset+=50;await loadCases();});
$('rows').onclick=e=>{const b=e.target.closest('[data-case]');if(b)void run(()=>openCase(b.dataset.case));};
for(const input of['create','reply'])$(`${input}Files`).onchange=()=>{try{const files=checkFiles($(`${input}Files`));$(`${input}FileNames`).textContent=files.map(f=>f.name).join(' · ');$(`${input}Error`).textContent='';}catch(e){$(`${input}Error`).textContent=e.message;$(`${input}Files`).value='';$(`${input}FileNames`).textContent='';}};
$('createForm').onsubmit=e=>{e.preventDefault();void run(async()=>{const result=await api('create',{request_id:state.createId,subsidiary_id:$('company').value,area_id:$('area').value,category_id:$('category').value,subject:$('subject').value,description:$('description').value,priority:$('priority').value,files:await readFiles($('createFiles'))});$('createDialog').close();message(`Su caso ${result.number} fue creado. Puede consultar aquí las respuestas y el estado de sus avisos.`);await loadCases();await openCase(result.id);},'createError');};
$('replyForm').onsubmit=e=>{e.preventDefault();void run(async()=>{const c=state.detail.case;await api('reply',{id:c.id,version:c.version,request_id:state.replyId,status:$('replyStatus').value,body:$('replyBody').value,files:await readFiles($('replyFiles'))});await openCase(c.id);await loadCases();message('La respuesta y el estado del caso fueron guardados.');},'replyError');};
$('refreshDetail').onclick=()=>run(()=>openCase(state.detail.case.id),'replyError');
$('detailDialog').addEventListener('click',e=>{const b=e.target.closest('[data-file]');if(b)void run(async()=>{const response=await fetch(`/api/support/cases/${state.detail.case.id}/files/${b.dataset.file}`,{headers:headers()});if(!response.ok)throw Error('No fue posible descargar el adjunto.');const file=state.detail.attachments.find(x=>String(x.id)===b.dataset.file),url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);},'replyError');});
$('addCatalog').onclick=()=>editCatalog(null);
$('catalogsView').onclick=e=>{const b=e.target.closest('[data-edit-catalog]');if(b)editCatalog(b.dataset.editCatalog);};
$('catalogCode').oninput=()=>{$('catalogCode').value=$('catalogCode').value.toUpperCase();};
$('catalogForm').onsubmit=e=>{e.preventDefault();void run(async()=>{await api('catalog-save',{id:state.catalogId,kind:$('catalogKind').value,code:$('catalogCode').value,name:$('catalogName').value,active:$('catalogActive').checked});await loadOptions();$('catalogDialog').close();message('Catálogo actualizado.');},'catalogError');};
if(!localStorage.getItem('nexo_token')&&!sessionStorage.getItem('nexo_token')){sessionStorage.setItem('nexo_workspace_redirect',JSON.stringify({path:location.pathname+location.search,createdAt:Date.now()}));location.replace('/');}
else void run(async()=>{await loadOptions();await changeTab(state.tab);const id=new URLSearchParams(location.search).get('case');if(id&&/^[1-9][0-9]*$/.test(id))await openCase(id);});

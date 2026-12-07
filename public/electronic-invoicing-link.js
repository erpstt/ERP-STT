import {readRouteId} from './route-id.js?v=20261103-route-id-guard';
import {fiscalStatus,fiscalTypes} from './electronic-invoicing-status.js?v=1';

const targets={
  '/sales-invoice-view.html':['01','sale'],
  '/sales-note-view.html':new URLSearchParams(location.search).get('kind')==='DEBIT'?['02','debit']:['03','credit'],
  '/customer-payment-view.html':['10','payment'],
  '/supplier-invoice-view.html':['05','purchase'],
  '/supplier-invoice-entry.html':new URLSearchParams(location.search).get('view')==='1'?['05','purchase']:null
};
const source=targets[location.pathname], record=readRouteId(location.search);
const element=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node;};
async function request(action,data){
  const token=localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token');
  const device=localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token');
  if(!token)throw Error('Inicie sesión en Gentia.');
  const response=await fetch('/api/electronic-invoicing/'+action,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(device?{'X-Device-Token':device}:{})},
    body:JSON.stringify(data)
  });
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw Error(body?.error?.message||'No se pudo consultar el estado de Hacienda.');
  return body;
}
async function showStatus([type,kind],id){
  const {eligible,documents}=await request('transaction-status',{kind,id});
  if(!eligible&&!documents.length)return;
  const toolbar=document.querySelector('.toolbar-actions, .view-actions, .toolbar, .actions, .journal-actions, .gentia-header-actions');
  if(!toolbar)return;
  if(eligible){
    const link=document.createElement('a');
    link.className='button';
    link.href='/electronic-invoicing.html?type='+type+'&id='+id;
    link.textContent='Facturación electrónica';
    toolbar.append(link);
  }
  const section=element('section','');
  section.className='fiscal-transaction-status';
  section.setAttribute('aria-label','Estado de Hacienda');
  const heading=element('h2','Estado de Hacienda');
  heading.append(element('small','SANDBOX'));
  const list=element('ul','');
  list.setAttribute('aria-live','polite');
  section.append(heading,list);
  if(!documents.length)list.append(element('li','Pendiente de emisión electrónica'));
  for(const document of documents){
    const row=element('li',''), identity=element('strong',fiscalTypes[document.type]??document.type);
    const badge=element('span',''), detail=element('p',''), checked=element('small','');
    badge.className='fiscal-state';
    function render(){
      badge.textContent=fiscalStatus(document);
      badge.dataset.state=document.state;
      detail.textContent=document.haciendaMessage??'';
      detail.hidden=!detail.textContent;
      checked.textContent=document.checkedAt?'Consultado '+new Date(document.checkedAt).toLocaleString('es-CR',{timeZone:'America/Costa_Rica'}):'';
    }
    row.append(identity,badge);
    if(document.consecutivo)row.append(element('span',document.consecutivo));
    if(document.available){
      const refresh=element('button','Actualizar estado');
      refresh.type='button';
      refresh.onclick=async()=>{
        refresh.disabled=true;
        try{Object.assign(document,await request('status',{kind,id:document.id}));render();}
        catch(error){detail.textContent=error.message;detail.hidden=false;}
        finally{refresh.disabled=false;}
      };
      row.append(refresh);
      if(!['accepted','rejected','error'].includes(document.state)&&
         (!document.checkedAt||Date.now()-Date.parse(document.checkedAt)>120000))void refresh.onclick();
    }
    row.append(checked,detail);
    list.append(row);
    render();
  }
  const anchor=toolbar.closest('.toolbar, .journal-page > header')??toolbar;
  anchor.after(section);
}
if(source&&record)void showStatus(source,record).catch(()=>{});

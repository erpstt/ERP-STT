import {readRouteId} from './route-id.js?v=20261103-route-id-guard';

const targets={
  '/sales-invoice-view.html':['01','sale'],
  '/sales-note-view.html':new URLSearchParams(location.search).get('kind')==='DEBIT'?['02','debit']:['03','credit'],
  '/customer-payment-view.html':['10','payment'],
  '/supplier-invoice-view.html':['05','purchase'],
  '/supplier-invoice-entry.html':new URLSearchParams(location.search).get('view')==='1'?['05','purchase']:null
};
const source=targets[location.pathname], record=readRouteId(location.search);
if(source&&record){
  const [type,kind]=source;
  const token=localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token');
  const device=localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token');
  if(token)fetch('/api/electronic-invoicing/preview',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(device?{'X-Device-Token':device}:{})},
    body:JSON.stringify({type,kind,id:record})
  }).then(response=>{
    if(!response.ok)return;
    const toolbar=document.querySelector('.toolbar-actions, .view-actions, .toolbar, .actions, .journal-actions, .gentia-header-actions');
    if(!toolbar)return;
    const link=document.createElement('a');
    link.className='button';
    link.href='/electronic-invoicing.html?type='+type+'&id='+record;
    link.textContent='Facturación electrónica';
    toolbar.append(link);
  }).catch(()=>{});
}

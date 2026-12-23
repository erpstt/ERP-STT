// Only renders after the server confirms the active subsidiary is Dominican.
const paths={
 '/supplier-invoice-entry.html':'purchase','/supplier-invoice-view.html':'purchase',
 '/sales-invoice-entry.html':'sale','/sales-invoice-view.html':'sale',
 '/supplier-payment-view.html':'supplier-payment','/customer-payment-view.html':'customer-payment'
};
const noteSide=location.pathname.startsWith('/supplier-note-')?'purchase':location.pathname.startsWith('/sales-note-')?'sale':null;
const noteType=new URLSearchParams(location.search).get('kind')==='DEBIT'?'debit':'credit';
const kind=noteSide?`${noteSide}-${noteType}`:paths[location.pathname],id=Number(new URLSearchParams(location.search).get('id'));
const nativeScript=[...document.querySelectorAll('script[type=module][src]')].find(script=>script.src.includes(location.pathname.replace('.html','.js')));
let documentReady=false;
try{if(nativeScript){await import(nativeScript.src);documentReady=!document.getElementById('error')?.textContent.trim();}}catch{}
if(documentReady&&kind&&Number.isSafeInteger(id)&&id>0){
 const token=localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token'),device=localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token');
 try{const response=await fetch(`/api/dominican-fiscal/get?kind=${encodeURIComponent(kind)}&id=${id}`,{headers:{Authorization:`Bearer ${token}`,'X-Device-Token':device||''}});const result=await response.json();if(response.ok&&result.applicable){
  const panel=document.createElement('section'),title=document.createElement('h2'),link=document.createElement('a');title.textContent='Información fiscal de República Dominicana';panel.append(title);
  link.textContent='Completar / consultar datos fiscales';const url=new URL('/dominican-fiscal.html',location.origin);url.searchParams.set('kind',kind);url.searchParams.set('id',id);link.href=url.pathname+url.search;
  if(kind.endsWith('payment')){const label=document.createElement('label'),input=document.createElement('select');label.textContent='Factura aplicada al pago o cobro';const empty=document.createElement('option');empty.value='';empty.textContent='Seleccione una factura';input.append(empty);for(const invoice of result.applications||[]){const option=document.createElement('option');option.value=invoice.id;option.textContent=invoice.number;input.append(option);}label.append(input);panel.append(label);link.hidden=true;input.onchange=()=>{const invoiceId=Number(input.value);link.hidden=!Number.isSafeInteger(invoiceId)||invoiceId<=0;url.searchParams.set('invoiceId',invoiceId);link.href=url.pathname+url.search;};}
  panel.append(link);(document.querySelector('main')||document.body).append(panel);
 }}catch{/* Existing accounting screen remains usable when fiscal context is unavailable. */}
}

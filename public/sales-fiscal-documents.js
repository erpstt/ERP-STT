import {fiscalStatus,fiscalTypes,renderHaciendaResponse,requestFiscal} from './electronic-invoicing-status.js?v=20261208-hacienda-diagnostics';

const $=id=>document.getElementById(id);
export const safeName=value=>String(value||'factura.pdf').replace(/[\\/:*?"<>|\r\n]/g,'-');
export function downloadBlob(blob,fileName){
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=fileName;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
const fileTypes=[
  {action:'pdf',format:'PDF',title:'PDF electrónico',description:'Representación del comprobante emitido.',suffix:'electrónico.pdf'},
  {action:'xml',format:'XML',title:'XML firmado',description:'Comprobante firmado digitalmente.',suffix:'firmado.xml'},
  {action:'xml-respuesta',format:'XML',title:'Respuesta de Hacienda',description:'Respuesta oficial del Ministerio de Hacienda.',suffix:'respuesta-hacienda.xml'}
];
const sectionMarkup=`
  <header class="invoice-fiscal-header">
    <div><h2 id="invoiceFiscalTitle">Comprobantes electrónicos</h2><span class="invoice-fiscal-environment">SANDBOX</span></div>
    <a id="invoiceFiscalWorkspace" hidden>Ir a facturación electrónica</a>
  </header>
  <p id="invoiceFiscalMessage" role="status" hidden></p>
  <button id="invoiceFiscalRetry" type="button" hidden>Volver a consultar</button>
  <div id="invoiceFiscalDocuments"></div>`;
const previewMarkup=`
  <header>
    <div><h2 id="invoiceFiscalPreviewTitle"></h2><p id="invoiceFiscalPreviewNumber"></p></div>
    <form method="dialog"><button type="submit" autofocus>Cerrar</button></form>
  </header>
  <p id="invoiceFiscalPreviewStatus" role="status"></p>
  <div id="invoiceFiscalPreviewContent"></div>
  <footer><button id="invoiceFiscalPreviewDownload" type="button" hidden>Descargar archivo</button></footer>`;
const element=(tag,text,className)=>{
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  if(className)item.className=className;
  return item;
};
function actionButton(text,label=text){
  const button=element('button',text);
  button.type='button';button.setAttribute('aria-label',label);
  return button;
}
function showMessage(target,message,error=false){
  target.textContent=message;target.hidden=!message;
  target.toggleAttribute('data-error',error);
}
const finalStates=new Set(['accepted','rejected','aceptado','rechazado']);
const finalStatus=doc=>finalStates.has(doc.state)||finalStates.has(String(doc.haciendaStatus??'').trim().toLowerCase());
const fiscalDate=new Intl.DateTimeFormat('es-CR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Costa_Rica'});

async function fetchFile(request,file,id,signal){
  const blob=await request(file.action,id,{binary:true,signal});
  const mime=blob.type.split(';',1)[0];
  const valid=file.format==='PDF'?mime==='application/pdf'&&(await blob.slice(0,5).text())==='%PDF-':['application/xml','text/xml'].includes(mime);
  if(!blob.size||!valid)throw Error('FacturaenCR devolvió un archivo inválido.');
  return blob;
}

function previewFiles(number,request){
  const dialog=element('dialog',undefined,'invoice-fiscal-preview');
  dialog.id='invoiceFiscalPreview';
  dialog.setAttribute('aria-labelledby','invoiceFiscalPreviewTitle');
  dialog.innerHTML=previewMarkup;
  document.body.append(dialog);
  const content=$('invoiceFiscalPreviewContent');
  const status=$('invoiceFiscalPreviewStatus'),download=$('invoiceFiscalPreviewDownload');
  let controller, url;
  function reset(){
    controller?.abort();
    content.replaceChildren();
    if(url)URL.revokeObjectURL(url);
    url=null;
    download.onclick=null;
  }
  dialog.onclose=()=>{if(!dialog.open)reset();};
  return async (file,id,filename)=>{
    if(dialog.open)return;
    reset();
    const operation=new AbortController();controller=operation;
    $('invoiceFiscalPreviewTitle').textContent=file.title;
    $('invoiceFiscalPreviewNumber').textContent=number;
    download.hidden=true;
    showMessage(status,'Cargando archivo…');
    dialog.showModal();
    try{
      const blob=await fetchFile(request,file,id,operation.signal);
      if(!dialog.open||operation!==controller)return;
      const downloadOnly=file.format==='PDF'&&navigator.pdfViewerEnabled===false;
      if(file.format==='PDF'&&!downloadOnly){
        const frame=element('iframe');
        url=URL.createObjectURL(new Blob([blob],{type:'application/pdf'}));
        frame.src=url;frame.title=file.title;
        content.append(frame);
      }else if(file.format==='XML'){
        const text=await blob.text();
        if(!dialog.open||operation!==controller)return;
        const reader=element('pre',text);
        reader.tabIndex=0;reader.setAttribute('aria-label',file.title);
        content.append(reader);
      }
      showMessage(status,downloadOnly?'Descargue el PDF para abrirlo en su visor.':'');
      download.hidden=false;
      download.onclick=()=>downloadBlob(blob,filename);
    }catch(error){
      if(dialog.open&&operation===controller)showMessage(status,error.message,true);
    }
  };
}

function renderDocument(doc,number,preview,request,reload){
  const card=element('article',undefined,'invoice-fiscal-document');
  const header=element('header',undefined,'invoice-fiscal-document-header');
  const info=element('div'),title=element('h3',fiscalTypes[doc.type]??'Comprobante electrónico');
  const status=element('span',undefined,'fiscal-state'),checked=element('small');
  const feedback=element('p',undefined,'invoice-fiscal-feedback');
  const detail=element('div',undefined,'invoice-fiscal-feedback');
  const refresh=actionButton('Actualizar estado');
  feedback.setAttribute('role','status');
  refresh.hidden=!doc.available;
  const stateLine=element('div',undefined,'invoice-fiscal-state-line');
  stateLine.setAttribute('aria-live','polite');
  stateLine.append(status,checked);
  info.append(title,stateLine);
  if(doc.consecutivo)info.append(element('p','Consecutivo electrónico '+doc.consecutivo,'invoice-fiscal-consecutive'));
  header.append(info,refresh);
  card.append(header,detail,feedback);

  let responseActions,responsePending;
  if(doc.available){
    const files=element('div',undefined,'invoice-fiscal-file-list');
    for(const file of fileTypes){
      const item=element('div',undefined,'invoice-fiscal-file');
      const heading=element('div',undefined,'invoice-fiscal-file-heading');
      const mark=element('span',file.format,'invoice-fiscal-format');mark.setAttribute('aria-hidden','true');
      heading.append(mark,element('h4',file.title));
      const actions=element('div',undefined,'invoice-fiscal-file-actions');
      const open=actionButton('Ver','Ver '+file.title),download=actionButton('Descargar','Descargar '+file.title);
      const filename=safeName([number,doc.consecutivo||doc.type,file.suffix].join('-'));
      open.onclick=()=>{showMessage(feedback,'');void preview(file,doc.id,filename);};
      download.onclick=async()=>{
        download.disabled=true;showMessage(feedback,'');
        try{downloadBlob(await fetchFile(request,file,doc.id),filename);}
        catch(error){showMessage(feedback,error.message,true);}
        finally{download.disabled=false;}
      };
      actions.append(open,download);
      item.append(heading,element('p',file.description),actions);
      if(file.action==='xml-respuesta'){
        responseActions=actions;
        responsePending=element('small','Pendiente de respuesta','invoice-fiscal-pending');
        item.append(responsePending);
      }
      files.append(item);
    }
    card.append(files);
  }
  function renderStatus(){
    status.textContent=fiscalStatus(doc)+(doc.historical?' · Intento anterior':'');
    status.dataset.state=doc.state;
    checked.textContent=Number.isFinite(Date.parse(doc.checkedAt))?'Consultado '+fiscalDate.format(new Date(doc.checkedAt)):'';
    renderHaciendaResponse(detail,doc);
    if(responseActions){
      responseActions.hidden=!finalStatus(doc);
      responsePending.hidden=!responseActions.hidden;
    }
  }
  refresh.onclick=async()=>{
    refresh.disabled=true;showMessage(feedback,'');
    try{
      const status=await request('status',doc.id);
      const justRejected=doc.state!==status.state&&status.state==='rejected'&&!doc.historical;
      Object.assign(doc,status);
      renderStatus();
      if(justRejected)await reload();
    }
    catch(error){showMessage(feedback,error.message,true);}
    finally{refresh.disabled=false;}
  };
  renderStatus();
  if(doc.available&&!finalStatus(doc)&&doc.state!=='error'&&(!doc.checkedAt||Date.now()-Date.parse(doc.checkedAt)>120000))void refresh.onclick();
  return card;
}

export async function loadSalesFiscalDocuments({kind,type,id,number,costaRican}){
  const section=$('fiscalDocuments');
  section.innerHTML=sectionMarkup;
  const list=$('invoiceFiscalDocuments'),message=$('invoiceFiscalMessage');
  const retry=$('invoiceFiscalRetry'),workspace=$('invoiceFiscalWorkspace');
  const request=(action,recordId,options)=>requestFiscal(action,{kind,id:recordId},options);
  const preview=previewFiles(number,request);
  async function load(){
    retry.hidden=true;
    if(costaRican){section.hidden=false;showMessage(message,'Consultando comprobantes electrónicos…');}
    try{
      const {eligible,documents=[]}=await request('transaction-status',id);
      const rejected=documents.find(doc=>doc.canReplace);
      section.hidden=!eligible&&!documents.length;
      workspace.hidden=!eligible;
      workspace.href='/electronic-invoicing.html?'+new URLSearchParams({type:rejected?.type??documents[0]?.type??type,id,...(rejected?{replace:rejected.id}:{})});
      workspace.textContent=rejected?'Corregir y volver a emitir':'Ir a facturación electrónica';
      list.replaceChildren(...documents.map(doc=>renderDocument(doc,number,preview,request,load)));
      showMessage(message,eligible&&!documents.length?'Pendiente de emisión electrónica.':'');
    }catch(error){
      if(section.hidden)return;
      showMessage(message,error.message,true);retry.hidden=false;
    }
  }
  retry.onclick=load;
  await load();
}

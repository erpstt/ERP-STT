import {fiscalStatus,fiscalTypes,requestFiscal} from './electronic-invoicing-status.js?v=20261208-fiscal-files';

const $=id=>document.getElementById(id);
const fileTypes=[
  {action:'pdf',format:'PDF',title:'PDF electrónico',description:'Representación del comprobante emitido.',suffix:'electrónico.pdf'},
  {action:'xml',format:'XML',title:'XML firmado',description:'Comprobante firmado digitalmente.',suffix:'firmado.xml'},
  {action:'xml-respuesta',format:'XML',title:'Respuesta de Hacienda',description:'Respuesta oficial del Ministerio de Hacienda.',suffix:'respuesta-hacienda.xml'}
];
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

async function fetchFile(file,id,signal){
  const blob=await requestFiscal(file.action,{kind:'sale',id},{binary:true,signal});
  const mime=blob.type.split(';',1)[0];
  const valid=file.format==='PDF'?mime==='application/pdf'&&(await blob.slice(0,5).text())==='%PDF-':['application/xml','text/xml'].includes(mime);
  if(!blob.size||!valid)throw Error('FacturaenCR devolvió un archivo inválido.');
  return blob;
}

function previewFiles(invoiceNumber,downloadBlob){
  const dialog=$('invoiceFiscalPreview'),content=$('invoiceFiscalPreviewContent');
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
    const request=new AbortController();controller=request;
    $('invoiceFiscalPreviewTitle').textContent=file.title;
    $('invoiceFiscalPreviewNumber').textContent=invoiceNumber;
    download.hidden=true;
    showMessage(status,'Cargando archivo…');
    dialog.showModal();
    try{
      const blob=await fetchFile(file,id,request.signal);
      if(!dialog.open||request!==controller)return;
      const downloadOnly=file.format==='PDF'&&navigator.pdfViewerEnabled===false;
      if(file.format==='PDF'&&!downloadOnly){
        const frame=element('iframe');
        url=URL.createObjectURL(new Blob([blob],{type:'application/pdf'}));
        frame.src=url;frame.title=file.title;
        content.append(frame);
      }else if(file.format==='XML'){
        const text=await blob.text();
        if(!dialog.open||request!==controller)return;
        const reader=element('pre',text);
        reader.tabIndex=0;reader.setAttribute('aria-label',file.title);
        content.append(reader);
      }
      showMessage(status,downloadOnly?'Descargue el PDF para abrirlo en su visor.':'');
      download.hidden=false;
      download.onclick=()=>downloadBlob(blob,filename);
    }catch(error){
      if(dialog.open&&request===controller)showMessage(status,error.message,true);
    }
  };
}

function renderDocument(doc,invoiceNumber,preview,downloadBlob,safeName){
  const card=element('article',undefined,'invoice-fiscal-document');
  const header=element('header',undefined,'invoice-fiscal-document-header');
  const info=element('div'),title=element('h3',fiscalTypes[doc.type]??'Comprobante electrónico');
  const status=element('span',undefined,'fiscal-state'),checked=element('small');
  const feedback=element('p',undefined,'invoice-fiscal-feedback');
  const detail=element('p',undefined,'invoice-fiscal-feedback');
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
      const filename=safeName([invoiceNumber,doc.consecutivo||doc.type,file.suffix].join('-'));
      open.onclick=()=>{showMessage(feedback,'');void preview(file,doc.id,filename);};
      download.onclick=async()=>{
        download.disabled=true;showMessage(feedback,'');
        try{downloadBlob(await fetchFile(file,doc.id),filename);}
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
    status.textContent=fiscalStatus(doc);
    status.dataset.state=doc.state;
    checked.textContent=Number.isFinite(Date.parse(doc.checkedAt))?'Consultado '+fiscalDate.format(new Date(doc.checkedAt)):'';
    showMessage(detail,doc.haciendaMessage??'');
    if(responseActions){
      responseActions.hidden=!finalStatus(doc);
      responsePending.hidden=!responseActions.hidden;
    }
  }
  refresh.onclick=async()=>{
    refresh.disabled=true;showMessage(feedback,'');
    try{Object.assign(doc,await requestFiscal('status',{kind:'sale',id:doc.id}));renderStatus();}
    catch(error){showMessage(feedback,error.message,true);}
    finally{refresh.disabled=false;}
  };
  renderStatus();
  if(doc.available&&!finalStatus(doc)&&doc.state!=='error'&&(!doc.checkedAt||Date.now()-Date.parse(doc.checkedAt)>120000))void refresh.onclick();
  return card;
}

export async function loadInvoiceFiscalDocuments({id,invoiceNumber,costaRican,downloadBlob,safeName}){
  const section=$('fiscalDocuments'),list=$('invoiceFiscalDocuments'),message=$('invoiceFiscalMessage');
  const retry=$('invoiceFiscalRetry'),workspace=$('invoiceFiscalWorkspace');
  const preview=previewFiles(invoiceNumber,downloadBlob);
  async function load(){
    retry.hidden=true;
    if(costaRican){section.hidden=false;showMessage(message,'Consultando comprobantes electrónicos…');}
    try{
      const {eligible,documents}=await requestFiscal('transaction-status',{kind:'sale',id});
      section.hidden=!eligible&&!documents.length;
      workspace.hidden=!eligible;
      workspace.href='/electronic-invoicing.html?'+new URLSearchParams({type:documents[0]?.type??'01',id});
      list.replaceChildren(...documents.map(doc=>renderDocument(doc,invoiceNumber,preview,downloadBlob,safeName)));
      showMessage(message,eligible&&!documents.length?'Pendiente de emisión electrónica.':'');
    }catch(error){
      if(section.hidden)return;
      showMessage(message,error.message,true);retry.hidden=false;
    }
  }
  retry.onclick=load;
  await load();
}

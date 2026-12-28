import {bindSupportText} from './support-i18n.js?v=20261228-support-i18n';
// Keep FileList in sync with the visible selection; uploads retain the existing
// validation and authenticated submission path in support.js.
export function createAttachmentPicker({input,button,zone,list,status,error,validate,isBusy=()=>false}) {
  let selected=[],dragDepth=0;
  const size=value=>value<1024*1024?`${Math.max(1,Math.ceil(value/1024))} KB`:`${new Intl.NumberFormat('es',{maximumFractionDigits:1}).format(value/(1024*1024))} MB`;
  const sync=()=>{const transfer=new DataTransfer();selected.forEach(file=>transfer.items.add(file));input.files=transfer.files;};
  function render(){
    list.replaceChildren();bindSupportText(status,`${selected.length} de 3 archivos`);
    bindSupportText(button,selected.length?'Agregar archivos':'Seleccionar archivos');
    for(const[index,file]of selected.entries()){
      const row=document.createElement('div');row.className='attachment-item';
      const type=document.createElement('span');type.className='attachment-type';type.textContent=file.name.split('.').pop().toUpperCase();type.setAttribute('aria-hidden','true');
      const copy=document.createElement('div');copy.className='attachment-copy';const name=document.createElement('strong');name.textContent=file.name;name.title=file.name;const detail=document.createElement('small');detail.textContent=size(file.size);copy.append(name,detail);
      const remove=document.createElement('button');remove.type='button';remove.className='attachment-remove';remove.textContent='×';remove.setAttribute('aria-label',`Quitar ${file.name}`);remove.title=`Quitar ${file.name}`;remove.onclick=()=>{if(isBusy())return;selected.splice(index,1);sync();bindSupportText(error,'');render();};
      row.append(type,copy,remove);list.append(row);
    }
  }
  function add(files){
    if(isBusy()){sync();return;}
    const merged=[...selected];for(const file of files)if(!merged.some(old=>old.name===file.name&&old.size===file.size&&old.lastModified===file.lastModified))merged.push(file);
    try{validate(merged);selected=merged;bindSupportText(error,'');}catch(e){bindSupportText(error,e.message);}
    sync();render();
  }
  const isFileDrag=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
  button.onclick=()=>{if(!isBusy())input.click();};input.onchange=()=>add([...input.files]);
  zone.addEventListener('dragenter',e=>{if(!isFileDrag(e))return;e.preventDefault();if(!isBusy()){dragDepth++;zone.classList.add('is-dragging');}});
  zone.addEventListener('dragover',e=>{if(!isFileDrag(e))return;e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect=isBusy()?'none':'copy';});
  zone.addEventListener('dragleave',e=>{if(!isFileDrag(e))return;e.preventDefault();dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)zone.classList.remove('is-dragging');});
  zone.addEventListener('drop',e=>{if(!isFileDrag(e))return;e.preventDefault();dragDepth=0;zone.classList.remove('is-dragging');add([...e.dataTransfer.files]);});
  render();return{reset(){selected=[];input.value='';bindSupportText(error,'');dragDepth=0;zone.classList.remove('is-dragging');render();}};
}

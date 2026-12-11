// The native select remains the filter contract. Checkboxes replace Ctrl-click.
export function createSubsidiaryPicker(select,root){
 let companies=[],activeId=null;
 const toggle=document.createElement('button');toggle.type='button';toggle.id='subsidiaryToggle';toggle.className='subsidiary-toggle';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','subsidiaryPanel');toggle.setAttribute('aria-describedby','subsidiaryHelp');
 const selection=document.createElement('span');selection.id='subsidiarySelection';const chevron=document.createElement('span');chevron.textContent='⌄';chevron.setAttribute('aria-hidden','true');toggle.append(selection,chevron);root.append(toggle);
 const panel=document.createElement('div');panel.id='subsidiaryPanel';panel.className='subsidiary-panel';panel.hidden=true;panel.setAttribute('role','group');panel.setAttribute('aria-labelledby','subsidiariesLabel');root.append(panel);
 const search=document.createElement('input');search.type='search';search.id='subsidiarySearch';search.placeholder='Buscar empresa o moneda…';search.setAttribute('aria-label','Buscar subsidiaria');panel.append(search);
 const tools=document.createElement('div');tools.className='subsidiary-actions';panel.append(tools);
 const button=(label,handler)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=handler;tools.append(b);return b;};
 const list=document.createElement('div');list.className='subsidiary-options';panel.append(list);
 const footer=document.createElement('div');footer.className='subsidiary-footer';const count=document.createElement('span');count.setAttribute('aria-live','polite');const done=document.createElement('button');done.type='button';done.textContent='Aplicar selección';footer.append(count,done);panel.append(footer);
 const ids=()=>new Set([...select.selectedOptions].map(o=>String(o.value)));
 const visible=()=>{const term=search.value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es');return companies.filter(c=>(c.name+' '+c.currencyCode).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es').includes(term));};
 const close=()=>{panel.hidden=true;toggle.setAttribute('aria-expanded','false');};
 const emit=()=>{select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));};
 function sync(){const scrollTop=list.scrollTop,focused=list.contains(document.activeElement)?document.activeElement.value:null;const chosen=ids(),names=companies.filter(c=>chosen.has(String(c.id)));selection.textContent=names.length===1?names[0].name:names.length?`${names.length} subsidiarias seleccionadas`:'Seleccione las subsidiarias';toggle.title=names.map(c=>c.name).join('\n');toggle.setAttribute('aria-label','Subsidiarias: '+selection.textContent);toggle.classList.toggle('empty',!names.length);count.textContent=`${names.length} de ${companies.length} seleccionadas`;list.replaceChildren();
  for(const company of visible()){const label=document.createElement('label');label.className='subsidiary-option';const input=document.createElement('input');input.type='checkbox';input.value=String(company.id);input.checked=chosen.has(input.value);const text=document.createElement('span');text.textContent=company.name;const currency=document.createElement('small');currency.textContent=company.currencyCode||'Sin moneda';label.append(input,text,currency);list.append(label);input.oninput=e=>e.stopPropagation();input.onchange=e=>{e.stopPropagation();for(const option of select.options)if(option.value===input.value)option.selected=input.checked;emit();};}
  if(!list.children.length){const empty=document.createElement('p');empty.textContent='No se encontraron subsidiarias.';list.append(empty);}
  if(focused!==null)[...list.querySelectorAll('input')].find(input=>input.value===focused)?.focus({preventScroll:true});list.scrollTop=scrollTop;
 }
 button('Seleccionar visibles',()=>{const wanted=new Set(visible().map(c=>String(c.id)));for(const option of select.options)if(wanted.has(option.value))option.selected=true;emit();});
 button('Limpiar',()=>{for(const option of select.options)option.selected=false;emit();});
 button('Solo empresa activa',()=>{for(const option of select.options)option.selected=option.value===String(activeId);emit();});
 toggle.onclick=()=>{if(panel.hidden){panel.hidden=false;toggle.setAttribute('aria-expanded','true');search.value='';sync();search.focus();}else close();};
 done.onclick=()=>{close();toggle.focus();};search.oninput=e=>{e.stopPropagation();sync();};search.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
 root.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();toggle.focus();}});
 document.addEventListener('click',e=>{if(!root.contains(e.target))close();});
 select.addEventListener('change',sync);
 return{load(rows,id){companies=rows;activeId=id;close();sync();},close,sync};
}

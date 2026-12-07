let catalogRequest;

export function getTerritorialCatalog(){
  catalogRequest??=fetch('/cr-fiscal-territory.json?v=2026')
    .then(reply=>{
      if(!reply.ok)throw Error('Catálogo territorial no disponible');
      return reply.json();
    })
    .catch(()=>{catalogRequest=null;return null;});
  return catalogRequest;
}

const labels={provincia:'Provincia',canton:'Cantón',distrito:'Distrito'};
const compare=new Intl.Collator('es-CR');
const sortedEntries=entries=>Object.entries(entries).sort(([first],[second])=>first.localeCompare(second));

export function renderTerritory(container,field,catalog,address,onChange){
  if(!catalog){
    for(const [key,label] of Object.entries({...labels,barrio:'Barrio'}))
      field(container,'ubicacion.'+key,label,address[key],value=>onChange(key,value));
    return;
  }
  const controls={};
  const barrioList=document.createElement('datalist');
  barrioList.id='fiscalNeighborhoods';
  let barrio;
  const provinces=Object.fromEntries(sortedEntries(catalog.provincias).map(([code,entry])=>[code,entry.nombre]));
  function available(){
    const province=catalog.provincias[address.provincia];
    const canton=province?.cantones?.[address.canton];
    return {
      provincia:provinces,
      canton:Object.fromEntries(sortedEntries(province?.cantones??{}).map(([code,entry])=>[code,entry.nombre])),
      distrito:canton?.distritos??{},
      barrios:catalog.barrios[[address.provincia,address.canton,address.distrito].join('')]??[]
    };
  }
  function refresh(){
    const data=available();
    for(const [key,control] of Object.entries(controls)){
      const previous=address[key];
      control.replaceChildren(new Option('Seleccione',''));
      for(const [code,name] of sortedEntries(data[key]))control.append(new Option(code+' - '+name,code));
      if(previous&&!Object.hasOwn(data[key],previous))control.append(new Option(previous+' (valor guardado)',previous));
      control.value=previous??'';
      control.disabled=key==='canton'&&!address.provincia||key==='distrito'&&!address.canton;
    }
    barrio.value=address.barrio??'';
    barrioList.replaceChildren(...[...data.barrios].sort(compare.compare).map(name=>new Option(name,name)));
  }
  function change(key,value){
    const level=['provincia','canton','distrito','barrio'];
    for(const lower of level.slice(level.indexOf(key)+1)){
      delete address[lower];
      onChange(lower,undefined);
    }
    address[key]=value;
    onChange(key,value);
    refresh();
  }
  for(const [key,label] of Object.entries(labels)){
    const code=String(address[key]??'');
    if(key!=='provincia'&&/^\d$/.test(code)){
      address[key]=code.padStart(2,'0');
      onChange(key,address[key]);
    }
    controls[key]=field(container,'ubicacion.'+key,label,address[key],value=>change(key,value),{enum:[]});
  }
  barrio=field(container,'ubicacion.barrio','Barrio o localidad',address.barrio,value=>onChange('barrio',value));
  barrio.setAttribute('list',barrioList.id);
  barrio.maxLength=50;
  container.append(barrioList);
  refresh();
}

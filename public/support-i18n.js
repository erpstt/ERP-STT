import {supportMessageKeys} from './support-message-keys.js?v=20261228-support-i18n';

const bindings=new WeakMap();
const elements=new Set();
const normalize=value=>String(value??'').replace(/\s+/g,' ').trim();
const escapePattern=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const templates=Object.entries(supportMessageKeys).filter(([source])=>source.includes('{p')).sort(([a],[b])=>b.replace(/\{p\d+\}/g,'').length-a.replace(/\{p\d+\}/g,'').length).map(([source,key])=>{
  const names=[];let cursor=0,pattern='';
  for(const match of source.matchAll(/\{(p\d+)\}/g)){pattern+=escapePattern(source.slice(cursor,match.index))+'([\\s\\S]*?)';names.push(match[1]);cursor=match.index+match[0].length;}
  return{key,names,pattern:new RegExp('^'+pattern+escapePattern(source.slice(cursor))+'$','u')};
});
export function supportBinding(source){
  const value=normalize(source),key=supportMessageKeys[value];if(key)return{key,parameters:{}};
  for(const template of templates){const match=String(source??'').trim().match(template.pattern);if(match)return{key:template.key,parameters:Object.fromEntries(template.names.map((name,i)=>[name,match[i+1]]))};}
  return null;
}
export function supportText(source){const binding=supportBinding(source);return binding?window.GentiaI18n?.t?.(binding.key,binding.parameters,String(source))??String(source):String(source??'');}
export function supportLocale(){return{en:'en-US',pt:'pt-BR',es:'es-CR'}[window.GentiaI18n?.locale||document.documentElement.lang]||'es-CR';}
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export function supportAttributes(source){const binding=supportBinding(source);return binding?` data-i18n="${escape(binding.key)}" data-i18n-params="${escape(JSON.stringify(binding.parameters))}"`:'';}
export function supportLabel(source){return`<span${supportAttributes(source)}>${escape(supportText(source))}</span>`;}
export function supportDateLabel(value,timeZone='America/Costa_Rica',options={dateStyle:'medium',timeStyle:'short'}){
  const settings={...options,timeZone};
  return `<span data-support-date="${escape(value)}" data-support-date-options="${escape(JSON.stringify(settings))}">${escape(new Intl.DateTimeFormat(supportLocale(),settings).format(new Date(value)))}</span>`;
}
export function bindSupportText(element,source){
  const binding=supportBinding(source);
  if(binding){element.dataset.i18n=binding.key;element.dataset.i18nParams=JSON.stringify(binding.parameters);bindings.set(element,{source:String(source),binding});elements.add(element);}
  else{delete element.dataset.i18n;delete element.dataset.i18nParams;bindings.delete(element);elements.delete(element);}
  element.textContent=supportText(source);return source;
}
export function bindSupportDateText(element,source,parameters={},dates={}){
  const values={...parameters};
  for(const[name,date]of Object.entries(dates))values[name]=new Intl.DateTimeFormat(supportLocale(),{dateStyle:'medium',timeStyle:'short',timeZone:'America/Costa_Rica',...date.options}).format(new Date(date.value));
  const key=supportMessageKeys[source];
  const fallback=source.replace(/\{(p\d+)\}/g,(match,name)=>values[name]??match);
  if(!key){bindSupportText(element,fallback);return;}
  const binding={key,parameters:values};
  element.dataset.i18n=key;element.dataset.i18nParams=JSON.stringify(values);
  bindings.set(element,{source:fallback,binding,dated:{source,parameters,dates}});elements.add(element);
  element.textContent=window.GentiaI18n?.t?.(key,values,fallback)??fallback;
}
// Text bindings are registered only by UI rendering code. Case subjects, replies,
// names, filenames and editable inputs never enter this registry implicitly.
window.addEventListener('gentia:language-changed',()=>{
  for(const element of elements){if(!element.isConnected){elements.delete(element);continue;}const binding=bindings.get(element);if(binding?.dated){const{source,parameters,dates}=binding.dated;bindSupportDateText(element,source,parameters,dates);}else if(binding)element.textContent=window.GentiaI18n?.t?.(binding.binding.key,binding.binding.parameters,binding.source)??binding.source;}
  document.querySelectorAll('[data-support-date]').forEach(element=>{element.textContent=new Intl.DateTimeFormat(supportLocale(),JSON.parse(element.dataset.supportDateOptions)).format(new Date(element.dataset.supportDate));});
});

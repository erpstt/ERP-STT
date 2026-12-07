type Activity = {code:string;name:string;primary:boolean};
type Taxpayer = {name:string;type:string;activities:Activity[]};
type Lookup = {expires:number;result:Promise<Taxpayer|null>};

const cache=new Map<string,Lookup>();
let retryAfter=0;

function unavailable(status:number,message:string):never {
  throw Object.assign(new Error(message),{status});
}
export function normalizeCrIdentification(value:unknown) {
  return String(value??'').trim().replace(/[\s-]/g,'').toUpperCase();
}
async function fetchTaxpayer(identification:string) {
  const url=new URL('https://api.hacienda.go.cr/fe/ae');
  url.searchParams.set('identificacion',identification);
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(6500),headers:{Accept:'application/json'}})
    .catch(()=>unavailable(502,'La API de Hacienda no está disponible en este momento.'));
  if(response.status===404)return null;
  if(response.status===429){
    const header=response.headers.get('Retry-After');
    const seconds=header&&/^\d+$/.test(header)?Number(header):(Date.parse(header??'')-Date.now())/1000;
    retryAfter=Date.now()+Math.min(120,Math.max(15,Number.isFinite(seconds)?seconds:30))*1000;
    unavailable(429,'Hacienda limitó temporalmente las consultas. Intente de nuevo en un momento.');
  }
  if(!response.ok)unavailable(502,'Hacienda no pudo completar la consulta.');
  const data=await response.json().catch(()=>null);
  if(typeof data?.nombre!=='string'||!Array.isArray(data.actividades))
    unavailable(502,'Hacienda devolvió una respuesta que Gentia no pudo leer.');
  const activities=new Map<string,Activity>();
  for(const item of data.actividades){
    if(item?.estado!=='A'||typeof item.codigo!=='string'||!/^(?:\d{4}\.\d|\d{6})$/.test(item.codigo))continue;
    const primary=item.tipo==='P';
    if(primary||!activities.has(item.codigo))
      activities.set(item.codigo,{code:item.codigo,name:typeof item.descripcion==='string'?item.descripcion.slice(0,220):'',primary});
  }
  return {name:data.nombre.slice(0,160),type:/^0[1-4]$/.test(data.tipoIdentificacion??'')?data.tipoIdentificacion:'',activities:[...activities.values()]};
}
export async function lookupCrTaxpayer(identification:string) {
  if(!/^(?:\d{9,12}|(?=.*\d)[A-Z\d]{10})$/.test(identification))
    unavailable(400,'Ingrese una identificación costarricense válida en la ficha fiscal.');
  const now=Date.now();
  const cached=cache.get(identification);
  if(cached&&cached.expires>now)return cached.result;
  if(retryAfter>now)unavailable(429,'Hacienda limitó temporalmente las consultas. Intente de nuevo en un momento.');
  if(cache.size>=256)cache.delete(cache.keys().next().value!);
  const result=fetchTaxpayer(identification);
  const entry:Lookup={expires:now+15*60000,result};
  cache.set(identification,entry);
  try{
    const value=await result;
    if(!value)entry.expires=now+5*60000;
    return value;
  }catch(error){
    if(cache.get(identification)===entry)cache.delete(identification);
    throw error;
  }
}

// The explicit load operator uses only this transport; no environment access.
export function productionLoadAdminHeaders(serviceRoleKey,extra) {
  const headers=new Headers(extra);
  headers.set('apikey',serviceRoleKey);
  headers.set('Content-Type','application/json');
  if(serviceRoleKey.startsWith('sb_secret_'))headers.delete('Authorization');
  else headers.set('Authorization','Bearer '+serviceRoleKey);
  return headers;
}

export async function productionLoadJsonFetch(url,init={},requestTimeoutMs=15000) {
  if(!Number.isSafeInteger(requestTimeoutMs)||requestTimeoutMs<1000||requestTimeoutMs>60000)
    throw new Error('Tiempo de espera del operador inválido.');
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),requestTimeoutMs);
  try{
    // Never forward a request body or apikey to a redirect destination.
    const response=await fetch(url,{...init,redirect:'error',signal:controller.signal});
    const text=await response.text();
    let data=null;try{data=text?JSON.parse(text):null;}catch{data=text;}
    return {response,data};
  }finally{clearTimeout(timeout);}
}

import{createHmac,randomUUID}from'node:crypto';
import{performance}from'node:perf_hooks';
import{fetchSupabase,getSupabaseConfig,withSupabaseRequestSignal}from'../database/supabase.client.js';
import{LoginRateLimitError}from'./login-rate-limit.js';
import{readLoginResponseJson,discardLoginResponseBody}from'./login-response-body.js';

const CONTROL_TIMEOUT_MS=5000;
const unavailable=()=>Object.assign(new Error('No fue posible confirmar el control de acceso. Inténtelo más tarde.'),{status:503});
export interface LoginCredentialReservation{readonly requestId:string;readonly authDeadlineAt:number;}
type ControlResult={version:1;requestId:string;status:string;retryAfterSeconds?:number};
function configuration(){const config=getSupabaseConfig(),key=process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();if(!config||!key)throw unavailable();return{config,key};}
function digests(ip:string|null|undefined,email:unknown,key:string){
 const address=typeof ip==='string'&&ip.length<=128?ip.trim().toLowerCase()||'unknown':'unknown';
 let account='unknown';if(typeof email==='string'){account=email.length<=1024?email.trim().toLowerCase():'<oversized-email>';if(account.length>254)account='<oversized-email>';}
 const digest=(scope:string,value:string)=>createHmac('sha256',key).update('gentia/credential-login/v1\0').update(scope).update('\0').update(value).digest('hex');
 const ipDigest=digest('ip',address);return{pairDigest:digest('pair',ipDigest+'\0'+account),ipDigest:process.env.TRUST_CLOUDFLARE_PROXY?.trim().toLowerCase()==='true'?ipDigest:null};
}
async function control(name:'security_reserve_login_credential_attempt'|'security_finish_login_credential_attempt',requestId:string,input:Record<string,unknown>):Promise<ControlResult>{
 const{config,key}=configuration();
 for(let attempt=0;attempt<2;attempt++){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),CONTROL_TIMEOUT_MS);timer.unref();
  try{
   const response=await withSupabaseRequestSignal(controller.signal,()=>fetchSupabase(new URL('/rest/v1/rpc/'+name,config.url),{method:'POST',redirect:'error',signal:controller.signal,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(input)}));
   if(!response.ok){discardLoginResponseBody(response);continue;}
   const value=await readLoginResponseJson(response,controller.signal,16*1024);
   if(!value||typeof value!=='object'||Array.isArray(value))continue;
   const result=value as Record<string,unknown>,statuses=name==='security_reserve_login_credential_attempt'?['reserved','limited','busy','rejected']:['accepted','busy','rejected'];
   if(result.version!==1||result.requestId!==requestId||typeof result.status!=='string'||!statuses.includes(result.status))continue;
   const keys=Object.keys(result).sort(),expected=result.status==='limited'?['requestId','retryAfterSeconds','status','version']:['requestId','status','version'];
   if(keys.length!==expected.length||keys.some((value,index)=>value!==expected[index]))continue;
   if(result.status==='limited'&&(!Number.isSafeInteger(result.retryAfterSeconds)||Number(result.retryAfterSeconds)<1||Number(result.retryAfterSeconds)>900))continue;
   if(result.status==='busy')continue;
   return result as unknown as ControlResult;
  }catch{/* Only the two idempotent control operations may be retried here. */}
  finally{clearTimeout(timer);}
 }
 throw unavailable();
}
export async function reserveLoginCredentialAttempt(ip:string|null|undefined,email:unknown):Promise<LoginCredentialReservation>{
 // Budget starts before reservation, not when its response finally arrives.
 const authDeadlineAt=performance.now()+100_000;
 const{key}=configuration(),requestId=randomUUID(),ids=digests(ip,email,key),result=await control('security_reserve_login_credential_attempt',requestId,{p_request_id:requestId,p_pair_digest:ids.pairDigest,p_ip_digest:ids.ipDigest});
 if(result.status==='limited')throw new LoginRateLimitError(result.retryAfterSeconds!);if(result.status!=='reserved')throw unavailable();return{requestId,authDeadlineAt};
}
export async function finishLoginCredentialAttempt(reservation:LoginCredentialReservation,success:boolean){
 const result=await control('security_finish_login_credential_attempt',reservation.requestId,{p_request_id:reservation.requestId,p_success:success});if(result.status!=='accepted')throw unavailable();
}
/** Own bounded context: compensating logout must survive an aborted HTTP request. */
export async function revokeIssuedAuthSession(accessToken:string){
 const config=getSupabaseConfig();if(!config)return;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),CONTROL_TIMEOUT_MS);timer.unref();
 try{const response=await withSupabaseRequestSignal(controller.signal,()=>fetchSupabase(new URL('/auth/v1/logout?scope=local',config.url),{method:'POST',redirect:'error',signal:controller.signal,headers:{apikey:config.anonKey,Authorization:`Bearer ${accessToken}`}}));discardLoginResponseBody(response);}
 catch{/* No credential is returned when remote revocation is uncertain. */}
 finally{clearTimeout(timer);}
}

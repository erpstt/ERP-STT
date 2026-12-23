import{createHmac}from'node:crypto';
import{boundedRateLimitKey}from'./bounded-rate-limit-state.js';
import{fetchSupabase,getSupabaseConfig,currentSupabaseRequestSignal}from'../database/supabase.client.js';
import{readLoginResponseJson,discardLoginResponseBody}from'./login-response-body.js';

export class RecoveryRequestAdmissionLimitError extends Error{
 constructor(readonly retryAfterSeconds:number){super('Recovery request admission limited.');}
}
const unavailable=()=>Object.assign(new Error('El servicio de recuperación no está disponible. Intente nuevamente.'),{status:503});

/** Counts every attempt, not only failures. One POST, never automatically retried:
 * a lost acknowledgement consumes at most one quota and cannot send Auth mail.
 * Existing local identity normalization and proxy policy remain unchanged.
 */
export async function admitRecoveryRequest(identity:unknown):Promise<void>{
 const config=getSupabaseConfig(),serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();if(!config||!serviceKey)throw unavailable();
 const digest=createHmac('sha256',serviceKey).update('gentia/recovery-request-admission/v1\0').update(boundedRateLimitKey(identity)).digest('hex');
 const controller=new AbortController(),parent=currentSupabaseRequestSignal(),abort=()=>controller.abort(unavailable());
 const timer=setTimeout(abort,5000);timer.unref();parent?.addEventListener('abort',abort,{once:true});if(parent?.aborted)abort();
 try{
  const response=await fetchSupabase(new URL('/rest/v1/rpc/security_admit_password_recovery_request',config.url),{method:'POST',redirect:'error',signal:controller.signal,headers:{apikey:serviceKey,Authorization:`Bearer ${serviceKey}`,'Content-Type':'application/json'},body:JSON.stringify({p_key_digest:digest})});
  if(!response.ok){discardLoginResponseBody(response);throw unavailable();}
  const value=await readLoginResponseJson(response,controller.signal,16*1024);
  if(controller.signal.aborted||parent?.aborted||!value||typeof value!=='object'||Array.isArray(value))throw unavailable();
  const result=value as Record<string,unknown>,expected=result.status==='limited'?['keyDigest','retryAfterSeconds','status','version']:['keyDigest','status','version'],keys=Object.keys(result).sort();
  if(result.version!==1||result.keyDigest!==digest||keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))throw unavailable();
  if(result.status==='limited'){
   if(!Number.isSafeInteger(result.retryAfterSeconds)||Number(result.retryAfterSeconds)<1||Number(result.retryAfterSeconds)>3600)throw unavailable();
   throw new RecoveryRequestAdmissionLimitError(Number(result.retryAfterSeconds));
  }
  if(result.status!=='admitted')throw unavailable();
 }catch(cause){if(cause instanceof RecoveryRequestAdmissionLimitError)throw cause;throw unavailable();}
 finally{clearTimeout(timer);parent?.removeEventListener('abort',abort);}
}

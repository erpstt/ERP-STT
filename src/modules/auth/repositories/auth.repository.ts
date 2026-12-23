import{registerTrustedLogin}from'../services/trusted-session.service.js';
import type { LoginDto } from '../dto/login.dto.js';
import { fetchSupabase, getSupabaseConfig, currentSupabaseRequestSignal } from '../../../core/database/supabase.client.js';
import { performance } from 'node:perf_hooks';
import { readLoginResponseJson, readLoginResponseText, loginResponseUnavailable, LoginResponseUnavailableError } from '../../../core/security/login-response-body.js';
import { withDeviceContext } from '../../../core/security/device-context.js';
import {issueSession,providerSession,type IssuedAuthSession} from '../services/session-credentials.js';
import{reserveLoginCredentialAttempt,finishLoginCredentialAttempt,revokeIssuedAuthSession}from'../../../core/security/distributed-login-rate-limit.js';

export interface AuthRepository {
  signIn(input: LoginDto, ipAddress?: string | null): Promise<IssuedAuthSession>;
}

export class SupabaseAuthRepository implements AuthRepository {
  async signIn(input: LoginDto, ipAddress: string | null = null) {
    return withDeviceContext(input.deviceToken, () => this.signInWithDevice(input, ipAddress));
  }

  private async signInWithDevice(input: LoginDto, ipAddress: string | null) {
    const config = getSupabaseConfig();
    if (!config) throw Object.assign(new Error('La autenticación con Supabase no está configurada.'),{status:503});

    const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();if(!serviceKey)throw Object.assign(Error('El registro seguro de sesiones no esta configurado.'),{status:503});
    const reservation=await reserveLoginCredentialAttempt(ipAddress,input.email);let completionStarted=false,issuedToken:string|undefined;
    try{
    const configuredTimeout=Number(process.env.SUPABASE_REQUEST_TIMEOUT_MS??20_000);
    const headerTimeout=Number.isFinite(configuredTimeout)&&configuredTimeout>=1000?configuredTimeout:20_000;
    const timeout=Math.min(headerTimeout,90_000,reservation.authDeadlineAt-performance.now());
    if(timeout<=0)throw loginResponseUnavailable();
    const controller=new AbortController(),httpSignal=currentSupabaseRequestSignal();
    const cancel=()=>controller.abort(loginResponseUnavailable());
    const timer=setTimeout(cancel,timeout);timer.unref();
    httpSignal?.addEventListener('abort',cancel,{once:true});if(httpSignal?.aborted)cancel();
    let response:Response,payload:unknown;
    try{
    response = await fetchSupabase(new URL('/auth/v1/token?grant_type=password', config.url), {
      method: 'POST',
      signal:controller.signal,
      headers: { 'Content-Type': 'application/json', apikey: serviceKey, Authorization:`Bearer ${serviceKey}` },
      body: JSON.stringify({ email: input.email, password: input.password })
    });
    payload=await readLoginResponseJson(response,controller.signal,256*1024);
    }catch(cause){if(controller.signal.aborted)throw loginResponseUnavailable();throw cause;}
    finally{clearTimeout(timer);httpSignal?.removeEventListener('abort',cancel);}
    if(response.ok&&payload&&typeof payload==='object'&&'access_token'in payload&&typeof payload.access_token==='string'&&payload.access_token.length<=16384)issuedToken=payload.access_token;
    if (!response.ok) {
      const message = typeof payload === 'object' && payload !== null
        ? String(('message' in payload && payload.message) || ('error_description' in payload && payload.error_description) || ('msg' in payload && payload.msg) || 'No fue posible iniciar sesión.')
        : 'No fue posible iniciar sesión.';
      throw new Error(message === 'Email not confirmed'
        ? 'Confirma tu correo electrónico antes de iniciar sesión.'
        : message);
    }
    if (typeof payload !== 'object' || payload === null || !('access_token' in payload) || !('user' in payload)) {
      throw new Error('Supabase devolvió una respuesta de autenticación inválida.');
    }
    const user = payload.user;
    if (typeof user !== 'object' || user === null || !('email' in user)) throw new Error('No fue posible obtener el usuario autenticado.');
    const accessToken=String(payload.access_token);
    const email=String(user.email);
    const authUserId='id'in user&&typeof user.id==='string'?user.id:'';
    const revokeAuthSession=()=>revokeIssuedAuthSession(accessToken);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(authUserId)){
      throw new Error('No fue posible validar la identidad del usuario en el ERP. Contacte al administrador.');
    }
    let freshSession:ReturnType<typeof providerSession>;
    freshSession=providerSession(payload);
    completionStarted=true;
    try{await finishLoginCredentialAttempt(reservation,true);}catch(cause){await revokeAuthSession();throw cause;}
    // A separate aggregate budget bounds the remaining remote login operations.
    // It does not change the already-confirmed credential outcome or bound CPU/hash work.
    const postController=new AbortController(),postDeadline=performance.now()+Math.min(headerTimeout,20_000);
    const cancelPost=()=>postController.abort(loginResponseUnavailable());
    const postTimer=setTimeout(cancelPost,Math.min(headerTimeout,20_000));postTimer.unref();
    httpSignal?.addEventListener('abort',cancelPost,{once:true});if(httpSignal?.aborted)cancelPost();
    const assertPostActive=()=>{if(postController.signal.aborted||performance.now()>=postDeadline){cancelPost();throw loginResponseUnavailable();}};
    try{
    let erpUserId:number;let erpExpiresAt:string;
    try{
      assertPostActive();
      const registered=await registerTrustedLogin(accessToken,authUserId,input.deviceToken,input.deviceName,ipAddress,postController.signal);erpUserId=registered.userId;erpExpiresAt=registered.expiresAt;
    }catch(cause){
      const responseUnavailable=cause instanceof LoginResponseUnavailableError||postController.signal.aborted;
      await revokeAuthSession();
      if(responseUnavailable)throw loginResponseUnavailable();
      throw new Error('El usuario no está aprovisionado correctamente o se encuentra inactivo en el ERP. Contacte al administrador.');
    }
    const request=async<T>(path:string,init:RequestInit={}):Promise<T>=>{assertPostActive();const result=await fetchSupabase(new URL(`/rest/v1/${path}`,config.url),{...init,signal:postController.signal,headers:{apikey:config.anonKey,Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',...(init.headers??{})}});const text=await readLoginResponseText(result,postController.signal,16*1024);assertPostActive();const value:unknown=text?JSON.parse(text):null;if(!result.ok)throw new Error(typeof value==='object'&&value&&'message'in value?String(value.message):'No fue posible registrar el usuario en el ERP.');return value as T;};
    try {
      const passwordHistory=await request<Array<{history_id:number}>>(`password_history?select=history_id&user_id=eq.${erpUserId}&limit=1`);
      if(!passwordHistory.length){const{hashPassword}=await import('../../../shared/services/password.service.js');await request('password_history',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({user_id:erpUserId,password_hash:await hashPassword(input.password)})});}
    } catch (cause) {
      await revokeAuthSession();
      throw cause;
    }
    try{assertPostActive();return issueSession(accessToken,{name:email.split('@')[0]!,email},erpExpiresAt,freshSession.refreshToken,input.deviceToken!.trim(),input.rememberMe===true);}
    catch(cause){await revokeAuthSession();throw cause;}
    }finally{clearTimeout(postTimer);httpSignal?.removeEventListener('abort',cancelPost);}
    }catch(cause){
      if(!completionStarted){if(issuedToken)await revokeIssuedAuthSession(issuedToken);await finishLoginCredentialAttempt(reservation,false);}
      throw cause;
    }
  }
}

import {getSupabaseConfig} from '../../core/database/supabase.client.js';
import {fetchReportSupabase,requireReportAccess} from './report-access.service.js';
export async function professionalServicesReport(auth:string,action:'options'|'run',filters?:unknown){
 await requireReportAccess(auth,'professional-services');
 if(action==='run'&&(!filters||typeof filters!=='object'||Array.isArray(filters)))throw Object.assign(Error('Revise los filtros del informe.'),{status:400});
 const config=getSupabaseConfig();if(!config)throw Error('Supabase no está configurado.');
 const response=await fetchReportSupabase(new URL('/rest/v1/rpc/'+(action==='options'?'professional_services_options':'run_professional_services_report'),config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(action==='options'?{}:{p_filters:filters})});
 let result:Record<string,unknown>;try{const value:unknown=await response.json();if(!value||typeof value!=='object'||Array.isArray(value))throw Error();result=value as Record<string,unknown>;}catch{throw Object.assign(Error('No fue posible leer el informe.'),{status:502});}
 if(!response.ok){const code=String(result.code||''),known=code==='22023'||code==='P0001'&&/^(Falta una tasa|Cada subsidiaria debe|Configure la moneda)/.test(String(result.message));const status=code==='42501'?403:known||code.startsWith('22')?400:500;throw Object.assign(Error(status===403?'El rol activo no puede consultar este informe.':known?String(result.message):status===400?'Revise los filtros del informe.':'No fue posible generar el informe.'),{status});}
 return result;
}

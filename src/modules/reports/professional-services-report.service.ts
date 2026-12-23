import {getSupabaseConfig} from '../../core/database/supabase.client.js';
import {fetchReportSupabase,requireReportAccess} from './report-access.service.js';
const safeValidationMessages=new Map<string,ReadonlySet<string>>([
 ['22023',new Set(['Filtros inválidos.','Seleccione las subsidiarias.','Seleccione un rango de fechas válido.','La fecha inicial no puede superar la final.','Revise el tipo, las columnas y la moneda.','Las subsidiarias tienen monedas locales distintas. Seleccione USD o consulte una moneda local a la vez.','Hay más de 20 000 líneas. Reduzca el rango de fechas o seleccione una subsidiaria para generar y exportar el informe completo.'])],
 ['P0001',new Set(['Cada subsidiaria debe tener un único libro principal activo.','Configure la moneda funcional y USD para presentar el estado financiero.'])]
]);
function publicValidation(code:string,rawCode:unknown,message:unknown,coercedMessage:string){
 if(typeof rawCode==='string'&&typeof message==='string'&&safeValidationMessages.get(rawCode)?.has(message))return message;
 if(code==='P0001'&&coercedMessage.startsWith('Falta una tasa'))return'Falta una tasa de conversión válida y única para el período y la empresa seleccionados. Revise las tasas consolidadas e inténtelo nuevamente.';
 return'Revise los filtros del informe.';
}
export async function professionalServicesReport(auth:string,action:'options'|'run',filters?:unknown){
 await requireReportAccess(auth,'professional-services');
 if(action==='run'&&(!filters||typeof filters!=='object'||Array.isArray(filters)))throw Object.assign(Error('Revise los filtros del informe.'),{status:400});
 const config=getSupabaseConfig();if(!config)throw Error('Supabase no está configurado.');
 const response=await fetchReportSupabase(new URL('/rest/v1/rpc/'+(action==='options'?'professional_services_options':'run_professional_services_report'),config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(action==='options'?{}:{p_filters:filters})});
 let result:Record<string,unknown>;try{const value:unknown=await response.json();if(!value||typeof value!=='object'||Array.isArray(value))throw Error();result=value as Record<string,unknown>;}catch{throw Object.assign(Error('No fue posible leer el informe.'),{status:502});}
 if(!response.ok){const code=String(result.code||''),known=code==='22023'||code==='P0001'&&/^(Falta una tasa|Cada subsidiaria debe|Configure la moneda)/.test(String(result.message));const status=code==='42501'?403:known||code.startsWith('22')?400:500;throw Object.assign(Error(status===403?'El rol activo no puede consultar este informe.':known?publicValidation(code,result.code,result.message,String(result.message)):status===400?'Revise los filtros del informe.':'No fue posible generar el informe.'),{status});}
 return result;
}

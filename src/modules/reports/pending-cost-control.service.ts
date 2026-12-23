import {fetchSupabase,getSupabaseConfig} from '../../core/database/supabase.client.js';
import {requireReportAccess} from './report-access.service.js';
import {assertRoleAccess} from '../security-catalogs/role-access-matrix.module.js';

const publicCostValidations=new Set([
 'El monto supera el saldo disponible.',
 'Revise las fechas del informe.',
 'Datos de reversión inválidos.',
 'Indique fecha, monto positivo con hasta seis decimales y motivo de al menos cinco caracteres.',
 'La fecha de reversión no puede preceder al asiento original.',
 'La fecha no puede preceder a una reversión ya registrada.'
]);
const publicCostStates=new Set([
 'El asiento de origen no está equilibrado.',
 'El mayor de origen contiene importes inválidos.',
 'El asiento no tiene impacto en el mayor.',
 'El mayor del asiento de origen no está equilibrado.',
 'La solicitud de reversión cambió. Vuelva a consultar el saldo.',
 'La fecha de reversión requiere un período contable abierto.',
 'Revise la tasa histórica del asiento.',
 'La reversión no quedó equilibrada.'
]);
function publicCostMessage(code:string,message:unknown,status:number){
 const known=code==='22023'?publicCostValidations:code==='55000'?publicCostStates:undefined;
 return typeof message==='string'&&known?.has(message)?message:status===409
  ?'El costo pendiente cambió o no puede reversarse. Consulte nuevamente el informe.'
  :'Revise monto, fecha y saldo.';
}

export async function pendingCostControl(auth:string,action:'options'|'run'|'reversal-options'|'reverse',input:Record<string,unknown>={}){
 await requireReportAccess(auth,'pending-cost-control');
 const reversing=action==='reverse'||action==='reversal-options';
 if(reversing)await assertRoleAccess(auth,'accounting:journals','edit');
 if(reversing&&(!Number.isSafeInteger(input.journalId)||Number(input.journalId)===0))throw Object.assign(Error('Seleccione un costo pendiente válido.'),{status:400});
 const names={options:'pending_cost_control_options',run:'run_pending_cost_control_report','reversal-options':'pending_cost_reversal_options',reverse:'reverse_pending_cost_journal'};
 const params=action==='run'?{p_filters:input}:action==='options'?{}:action==='reversal-options'?{p_journal_id:input.journalId}:{p_journal_id:input.journalId,p_payload:input.payload};
 const config=getSupabaseConfig();if(!config)throw Error('Supabase no está configurado.');
 const response=await fetchSupabase(new URL('/rest/v1/rpc/'+names[action],config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(params)});
 const data=await response.json() as Record<string,unknown>;
 if(!response.ok){const code=String(data.code||'');const status=response.status===401?401:response.status===403||code==='42501'?403:['22023','22P02','22007','22008'].includes(code)?400:['55000','23505','23503'].includes(code)?409:500;
  throw Object.assign(Error(status===403?'El rol activo no puede realizar esta operación.':status===401?'Debe iniciar sesión.':status===400||status===409?publicCostMessage(code,data.message,status): 'No fue posible procesar los costos pendientes.'),{status});}
 return data;
}

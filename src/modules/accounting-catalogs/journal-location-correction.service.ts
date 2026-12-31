import {fetchSupabase,getSupabaseConfig}from'../../core/database/supabase.client.js';
import {assertJournalAccess}from'./journal-entry.service.js';
const invalid=()=>Object.assign(new Error('Revise la partida, ubicación y motivo de la corrección.'),{status:400});
const validId=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>0;
export async function journalLocationCorrection(authorization:string,journalId:number,input?:unknown){
 await assertJournalAccess(authorization,'edit');if(!validId(journalId))throw invalid();
 let name='journal_line_location_correction_options',payload:Record<string,unknown>={p_journal_id:journalId};
 if(input!==undefined){
  if(!input||typeof input!=='object'||Array.isArray(input))throw invalid();
  const row=input as Record<string,unknown>,keys=['lineId','locationId','revision','reason','acknowledged'];
  if(Object.keys(row).some(key=>!keys.includes(key))||!validId(row.lineId)||!validId(row.locationId)||typeof row.revision!=='string'||!/^[a-f0-9]{32}$/.test(row.revision)
   ||typeof row.reason!=='string'||row.reason.trim().length<20||row.reason.trim().length>1000||row.acknowledged!==true)throw invalid();
  name='correct_journal_line_location';payload={p_journal_id:journalId,p_line_id:row.lineId,p_location_id:row.locationId,p_expected_revision:row.revision,p_reason:row.reason.trim()};
 }
 const config=getSupabaseConfig();if(!config)throw new Error('Supabase no está configurado.');
 const response=await fetchSupabase(new URL('/rest/v1/rpc/'+name,config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify(payload)});
 let result:unknown;try{result=await response.json();}catch{throw Object.assign(new Error('No fue posible confirmar la corrección. Consulte nuevamente el asiento.'),{status:503});}
 if(!response.ok){
  const code=(result as {code?:string}|null)?.code;
  if(response.status===401)throw Object.assign(new Error('La sesión no es válida.'),{status:401});
  if(response.status===403||code==='42501')throw Object.assign(new Error('Esta corrección requiere el rol Administrador y acceso a la subsidiaria del asiento.'),{status:403});
  if(code==='PJL01')throw Object.assign(new Error('La partida cambió. Actualice los datos y vuelva a revisar la corrección.'),{status:409});
  throw Object.assign(new Error(code==='22023'?'Seleccione una partida y ubicación válidas y escriba un motivo de 20 a 1000 caracteres.':'No se pudo aplicar la corrección de ubicación. El asiento y el pago conservan sus valores.'),{status:code==='22023'?400:code==='55000'?409:503});
 }
 return result;
}

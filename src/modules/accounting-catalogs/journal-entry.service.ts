import { fetchSupabase, getSupabaseConfig } from '../../core/database/supabase.client.js';
import { assertRoleAccess,myRoleAccess } from '../security-catalogs/role-access-matrix.module.js';
export async function assertJournalAccess(authorization:string,action:'view'|'create'|'edit'){
 if(!/^Bearer\s+\S+$/i.test(authorization))throw Object.assign(new Error('Debe iniciar sesión.'),{status:401});
 await assertRoleAccess(authorization,'accounting:journals',action);
}
export function journalRpcFailure(status:number,result:unknown):Error{
 const value=result as {code?:unknown;message?:unknown}|null;
 if(status===401)return Object.assign(new Error('La sesión no es válida.'),{status:401});
 if(status===403||value?.code==='42501')return Object.assign(new Error('No tiene permiso para realizar esta operación contable.'),{status:403});
 return new Error(typeof value?.message==='string'?value.message:'No fue posible guardar el asiento.');
}
async function call(authorization:string,functionName:string,body:Record<string,unknown>){
 const result=await readJournalRpc(authorization,functionName,body);
 return{journalId:Number(result)};
}
async function readJournalRpc(authorization:string,functionName:string,body:Record<string,unknown>){
 const config=getSupabaseConfig();if(!config)throw new Error('Supabase no está configurado.');
 const response=await fetchSupabase(new URL(`/rest/v1/rpc/${functionName}`,config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const raw=await response.text();const result:unknown=raw?JSON.parse(raw):null;
 if(!response.ok)throw journalRpcFailure(response.status,result);
 return result;
}
function formJournalId(value:number|null){
 if(value!==null&&(!Number.isSafeInteger(value)||value<=0))throw Object.assign(new Error('Seleccione un asiento válido.'),{status:400});
 return value;
}
export async function journalEntryOptions(authorization:string,section:string,journalId:number|null=null){
 await assertJournalAccess(authorization,journalId===null?'create':'edit');
 formJournalId(journalId);
 if(!['header','lines'].includes(section))throw Object.assign(new Error('Seleccione una sección válida del formulario.'),{status:400});
 return readJournalRpc(authorization,'manual_journal_form_options',{p_section:section,p_journal_id:journalId});
}
export async function journalEntryDetail(authorization:string,journalId:number){
 await assertJournalAccess(authorization,'edit');formJournalId(journalId);
 return readJournalRpc(authorization,'manual_journal_form_detail',{p_journal_id:journalId});
}
export async function journalEntrySupports(authorization:string,journalId:number){
 await assertJournalAccess(authorization,'edit');formJournalId(journalId);
 return readJournalRpc(authorization,'manual_journal_form_supports',{p_journal_id:journalId});
}
export const createJournalEntry=async(authorization:string,payload:Record<string,unknown>)=>{await assertJournalAccess(authorization,'create');return call(authorization,'create_journal_entry',{payload});};
export const updateJournalEntry=async(authorization:string,journalId:number,payload:Record<string,unknown>)=>{
 await assertJournalAccess(authorization,'edit');
 if(!Number.isSafeInteger(journalId)||journalId<=0)throw Object.assign(new Error('Seleccione un asiento válido.'),{status:400});
 return call(authorization,'update_journal_entry',{target_journal_id:journalId,payload});
};
export async function reverseManualJournal(authorization:string,journalId:number){
 await assertJournalAccess(authorization,'edit');
 if(!Number.isSafeInteger(journalId)||journalId<=0)throw Object.assign(new Error('Seleccione un asiento válido.'),{status:400});
 return (await call(authorization,'reverse_journal_entry',{target_journal_id:journalId})).journalId;
}

export async function voidJournalFromCatalog(authorization:string,journalId:number,payload:Record<string,unknown>){
 await assertJournalAccess(authorization,'edit');
 formJournalId(journalId);
 const reason=String(payload.reason??'').trim(),date=String(payload.date??'');
 if(payload.acknowledged!==true||reason.length<10||reason.length>1000||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Object.assign(Error('Confirme la anulación, indique una fecha y escriba un motivo de entre 10 y 1000 caracteres.'),{status:400});
 return{journalId:Number(await readJournalRpc(authorization,'void_journal_from_catalog',{p_journal_id:journalId,p_reason:reason,p_date:date}))};
}

export async function journalViewDetail(authorization:string,journalId:number){await assertJournalAccess(authorization,'view');formJournalId(journalId);try{const result=await readJournalRpc(authorization,'journal_view_detail',{p_journal_id:journalId})as Record<string,unknown>;const role=await myRoleAccess(authorization);const journals=Array.isArray(result?.journals)?result.journals as Record<string,unknown>[]:[];return{...result,access:{...(result?.access as Record<string,unknown>||{}),canCorrectLocation:role.isAdmin===true&&journals.some(row=>Number(row.journal_id)===journalId&&row.status==='CONTABILIZADO')}};}catch(error){if([401,403].includes(Number((error as {status?:number}).status)))throw error;throw Object.assign(new Error('No fue posible cargar el asiento solicitado. Intente nuevamente.'),{status:503});}}

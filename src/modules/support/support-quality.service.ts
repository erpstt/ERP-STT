import {fetchSupabase,getSupabaseConfig} from '../../core/database/supabase.client.js';
import {rpc,smtpStatus} from '../notifications/email-notification.service.js';
import {supportQualityPdf,type QualityReport} from './support-quality-pdf.js';
type Data=Record<string,unknown>;
export type QualityJob={id:string;lease:string;recipient:string;snapshot:QualityReport};
async function action(token:string,operation:string,payload:Data={}){
 const config=getSupabaseConfig();if(!config)throw Error('El servicio de soporte no está disponible.');
 const response=await fetchSupabase(new URL('/rest/v1/rpc/support_quality_action',config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({p_action:operation,p_payload:payload}),redirect:'error'});
 const result=await response.json() as Data;
 if(!response.ok)throw Object.assign(Error(response.status===403||result.code==='42501'?'No tiene permiso para administrar los informes de calidad.':result.code==='40001'?'La configuración cambió. Actualice antes de guardar.':'No fue posible completar la operación del informe. Revise el mes y el correo configurados.'),{status:response.status===401?401:response.status===403||result.code==='42501'?403:400});
 return result;
}
export async function supportQualityAction(token:string,operation:string,payload:Data){
 if(!['settings','save','send'].includes(operation))throw Object.assign(Error('Operación inválida.'),{status:400});
 if(operation==='send'&&!smtpStatus().enabled)throw Object.assign(Error('El servicio SMTP no está configurado. El informe puede descargarse en PDF.'),{status:503});
 return{...await action(token,operation,payload),smtpEnabled:smtpStatus().enabled};
}
export async function supportQualityDownload(token:string,month:string){
 const report=await action(token,'preview',{month}) as unknown as QualityReport;
 return{fileName:`GENTIA-Calidad-Soporte-${String(report.month).slice(0,7)}.pdf`,mimeType:'application/pdf',buffer:await supportQualityPdf(report)};
}
export async function deliverQualityJob(job:QualityJob,send:(message:Data)=>Promise<{accepted?:unknown[];messageId?:string}>,finish:(status:string,message:string|null,error:string|null)=>Promise<unknown>){
 if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(job.recipient)){await finish('ERROR',null,'Destinatario inválido.');return;}
 let pdf:Buffer;
 try{pdf=await supportQualityPdf(job.snapshot);}catch{await finish('ERROR',null,'No fue posible generar el PDF.');return;}
 let outcome;
 try{outcome=await send({from:process.env.SMTP_FROM,to:job.recipient,subject:`GENTIA | Calidad de soporte | ${String(job.snapshot.month).slice(0,7)}`,text:'Se adjunta el informe de Gestión de Calidad de soporte. El documento indica la fecha de corte, el alcance y la explicación de cada indicador. Uso interno.',attachments:[{filename:`GENTIA-Calidad-Soporte-${String(job.snapshot.month).slice(0,7)}.pdf`,content:pdf,contentType:'application/pdf'}],disableFileAccess:true,disableUrlAccess:true});}
 catch(cause){const error=cause as{responseCode?:number;command?:string};const known=!!error.responseCode||['CONN','AUTH','EHLO','HELO','STARTTLS','MAIL FROM','RCPT TO'].includes(error.command??'');await finish(known?'ERROR':'INCIERTO',null,known?'El servidor de correo rechazó el informe.':'No se pudo confirmar la entrega. Revise el correo antes de reenviar.');return;}
 await finish(outcome.accepted?.length?'ENVIADO':'ERROR',outcome.messageId??null,outcome.accepted?.length?null:'El servidor no aceptó al destinatario.');
}
export async function qualityWorkerCycle(schedule:boolean,send:(message:Data)=>Promise<{accepted?:unknown[];messageId?:string}>){
 if(schedule)await rpc('support_quality_schedule',{});
 const job=await rpc('support_quality_claim',{}) as QualityJob|null;
 if(!job)return false;
 await deliverQualityJob(job,send,(status,message,error)=>rpc('support_quality_finish',{p_id:job.id,p_lease:job.lease,p_status:status,p_message:message,p_error:error}));return true;
}

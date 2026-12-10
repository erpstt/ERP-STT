import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {rpc} from './email-notification.service.js';
import {startAdaptivePoller} from '../../core/runtime/adaptive-poller.js';

const MAX_SOURCE=5*1024*1024;
// Keep raster images only. Never render incoming email HTML or load remote images.
function replyImage(content:Buffer,mime:string){
 const starts=(bytes:number[])=>bytes.every((value,index)=>content[index]===value);
 return mime==='image/png'?starts([137,80,78,71,13,10,26,10]):mime==='image/jpeg'?starts([255,216,255]):mime==='image/gif'?['GIF87a','GIF89a'].includes(content.toString('ascii',0,6)):mime==='image/webp'?content.toString('ascii',0,4)==='RIFF'&&content.toString('ascii',8,12)==='WEBP':false;
}
export function statementReplyConnection(env:NodeJS.ProcessEnv=process.env){
 const mailbox=String(env.SMTP_USER??'').trim().toLowerCase();
 const configured=String(env.SMTP_HOST??'').toLowerCase()==='smtp.gmail.com'&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(mailbox)&&!!env.SMTP_PASSWORD;
 return{configured,enabled:configured&&env.STATEMENT_REPLIES_ENABLED!=='false',mailbox:configured?mailbox:null};
}
export function replyReferences(inReplyTo:unknown,references:unknown):string[]{
 const ids=(value:unknown)=>(Array.isArray(value)?value.map(String).join(' '):String(value??'')).match(/<[^<>\s\x00-\x1f\x7f]{1,998}>/g)??[];
 return [...new Set([...ids(inReplyTo),...ids(references).reverse()])].slice(0,100);
}
export async function parseStatementReply(source:Buffer,receivedAt:Date|string,mailbox:string,oversize=false){
 const parsed=await simpleParser(source,{skipHtmlToText:false,skipTextToHtml:true,skipImageLinks:true,maxHtmlLengthToParse:200000});
 const from=parsed.from?.value??[];if(from.length!==1||!from[0].address)return null;
 const sender=from[0].address.toLowerCase();if(!/^[^\s@,;<>\x00-\x1f\x7f]+@[^\s@,;<>\x00-\x1f\x7f]+\.[^\s@,;<>\x00-\x1f\x7f]+$/.test(sender)||sender===mailbox.toLowerCase())return null;
 const clean=(value:unknown)=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');
 if(parsed.headers.get('auto-submitted')&&String(parsed.headers.get('auto-submitted')).toLowerCase()!=='no')return null;
 const refs=replyReferences(parsed.inReplyTo,parsed.references);if(!refs.length||!parsed.messageId||!/^<[^<>\s\x00-\x1f\x7f]{1,998}>$/.test(parsed.messageId))return null;
 const received=new Date(receivedAt);if(!Number.isFinite(received.getTime()))return null;
 let imageBytes=0;
 const attachments=parsed.attachments.slice(0,30).map(a=>{
  const mime=String(a.contentType??'').toLowerCase().slice(0,100);
  const image=!oversize&&a.size<=2*1024*1024&&imageBytes+a.size<=3*1024*1024&&replyImage(a.content,mime);
  if(image)imageBytes+=a.size;
  return{name:clean(a.filename??'Adjunto').slice(0,500),mime,size:a.size,...(image?{data:`data:${mime};base64,${a.content.toString('base64')}`}:{})};
 });
 const content=oversize?'Respuesta recibida. El mensaje supera 5 MB; consulte su contenido completo y adjuntos en Gmail.':clean(parsed.text??'Sin contenido de texto disponible.');
 return{message_id:parsed.messageId,sender,sender_name:clean(from[0].name).slice(0,300),subject:clean(parsed.subject).slice(0,500),references:refs,
 sent_at:parsed.date&&Number.isFinite(parsed.date.getTime())?parsed.date.toISOString():null,received_at:received.toISOString(),body:content.length>99000?content.slice(0,99000)+'\n[Contenido recortado. Consulte el mensaje completo en Gmail.]':content,
 attachments,oversize};
}
type Target={id:string;message_id:string};
type Claim={lease:string;targets:Target[]};
// Injectable connection/RPC keep integration tests fully synthetic.
export async function syncStatementReplies(makeClient=(options:ConstructorParameters<typeof ImapFlow>[0])=>new ImapFlow(options),call=rpc){
 const config=statementReplyConnection();if(!config.enabled||!config.mailbox)return false;
 const mailbox=config.mailbox,claim=await call('statement_reply_claim',{p_mailbox:mailbox}) as Claim|null;if(!claim)return false;
 const client=makeClient({host:'imap.gmail.com',port:993,secure:true,auth:{user:mailbox,pass:process.env.SMTP_PASSWORD!},logger:false,disableAutoIdle:true,connectionTimeout:15000,greetingTimeout:15000,socketTimeout:20000,maxLiteralSize:MAX_SOURCE+65536,maxResponseSize:MAX_SOURCE+262144,tls:{minVersion:'TLSv1.2'}});
 client.on('error',()=>{});
 const checked:string[]=[],seen=new Set<number>();let error:string|null=null;
 try{
  await client.connect();const boxes=await client.list();const folder=boxes.find(box=>box.specialUse==='\\All')?.path??'INBOX';
  const lock=await client.getMailboxLock(folder,{readOnly:true});
  try{const deadline=Date.now()+110000;
   for(const target of claim.targets){
    if(Date.now()>deadline)break;
    if(!/^<[^<>\s\x00-\x1f\x7f]{1,998}>$/.test(target.message_id)){checked.push(target.id);continue;}
    const uids=await client.search({or:[{header:{'in-reply-to':target.message_id}},{header:{references:target.message_id}}]},{uid:true});
    // Do not mark the target as completely checked if its backlog needs another cycle.
    let complete=true;
    for(const uid of (uids||[])){
     if(Date.now()>deadline){complete=false;break;}
     if(seen.has(uid))continue;seen.add(uid);
     const meta=await client.fetchOne(uid,{size:true,internalDate:true,headers:['Message-ID','In-Reply-To','References','From','To','Subject','Date','Auto-Submitted']},{uid:true});if(!meta)continue;
     let source=meta.headers,oversize=(meta.size??0)>MAX_SOURCE;
     if(!oversize){const full=await client.fetchOne(uid,{source:true},{uid:true});if(!full||!full.source)continue;source=full.source;}
     if(!source||source.length>MAX_SOURCE+65536)continue;
     const parsed=await parseStatementReply(source,meta.internalDate||new Date(),mailbox,oversize);
     if(parsed)await call('statement_reply_ingest',{p_mailbox:mailbox,p_lease:claim.lease,p_message:parsed});
    }
    if(complete)checked.push(target.id);
   }
  }finally{lock.release();}
 }catch{error='No fue posible sincronizar las respuestas de Gmail. Revise el acceso IMAP de la cuenta utilizada para enviar.';}
 finally{try{await client.logout();}catch{client.close();}await call('statement_reply_finish',{p_mailbox:mailbox,p_lease:claim.lease,p_checked:checked,p_error:error});}
 return checked.length>0;
}
export function startStatementReplySync(){
 if(!statementReplyConnection().enabled)return;
 startAdaptivePoller(()=>syncStatementReplies(),{idleMilliseconds:120000,activeMilliseconds:120000,onError:()=>console.error('Estados de cuenta: no fue posible sincronizar las respuestas de Gmail.')});
}

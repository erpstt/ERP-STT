import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {supportDb} from './fixtures/support-db.mjs';

test('CSAT invitation waits for the matching resolution notice acceptance plus three minutes, across retries and reopenings',async t=>{
 const db=await supportDb();t.after(()=>db.close());
 for(const file of ['20261210170000_support_quality_monthly_report.sql','20261210182000_support_quality_requester_counts.sql','20261211014547_support_csat_surveys.sql','20261211024418_support_csat_resolution_email_delay.sql'])await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
 const q=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.d;
 const clock=at=>db.query("select set_config('test.csat_clock',$1,false)",[at]);
 await db.exec("create or replace function support_private.csat_now()returns timestamptz language sql volatile as $$select current_setting('test.csat_clock')::timestamptz$$;set test.csat_clock='2026-12-04 16:00Z';alter table support_private.messages alter column created_at set default support_private.csat_now();alter table support_private.csat_deliveries alter column available_at set default support_private.csat_now();");
 const action=(a,p={})=>q('select public.support_action($1,$2)d',[a,p]);
 const o=await action('options');const c=await action('create',{request_id:randomUUID(),subsidiary_id:1,area_id:o.catalogs.find(c=>c.kind==='area').id,category_id:o.catalogs.find(c=>c.kind==='category').id,subject:'Encuesta diferida',description:'Caso de prueba para validar el orden de los avisos.',priority:'MEDIA',files:[]});
 const reply=async status=>{const detail=await action('get',{id:c.id});const rid=randomUUID();await action('reply',{id:c.id,version:detail.case.version,request_id:rid,status,body:'Respuesta para verificar el orden de las notificaciones.',files:[]});return rid;};
 const claim=()=>q('select public.support_csat_claim()d');
 const notice=async(rid,status,sent)=>db.query("update support_private.email_jobs set status=$2,sent_at=$3 where case_id=$1 and event_key=$4 and recipient_kind='SOLICITANTE'",[c.id,status,sent,'reply:'+rid]);
 const first=await reply('RESUELTO');assert.equal(await claim(),null);
 await clock('2026-12-04T16:10Z');assert.equal(await claim(),null,'elapsed time from resolution alone cannot release the survey');
 await notice(first,'ERROR',null);assert.equal(await claim(),null);
 await notice(first,'INCIERTO',null);assert.equal(await claim(),null);
 // An unrelated accepted notice must never release this resolution cycle.
 await db.query("update support_private.email_jobs set status='ENVIADO',sent_at='2026-12-04T16:00Z' where case_id=$1 and event_key like 'create:%'",[c.id]);assert.equal(await claim(),null);
 await notice(first,'ENVIADO','2026-12-04T16:10Z');
 await clock('2026-12-04T16:12:59Z');assert.equal(await claim(),null);
 assert.equal(await q('select max(attempts) d from support_private.csat_deliveries'),0);
 await clock('2026-12-04T16:13Z');const j=await claim();assert.equal(j.kind,'INVITACION');
 assert.ok(await q('select public.support_csat_prepare($1,$2,$3)d',[j.id,j.lease,'a'.repeat(64)]));
 // Both claim and prepare enforce the dependency, even with an existing lease.
 await notice(first,'INCIERTO',null);assert.equal(await q('select public.support_csat_prepare($1,$2,$3)d',[j.id,j.lease,'a'.repeat(64)]),null);
 await notice(first,'ENVIADO','2026-12-04T16:10Z');
 await q("select public.support_csat_finish($1,$2,'ENVIADO',null,null)d",[j.id,j.lease]);
 const s=await q('select to_jsonb(s)d from support_private.csat_surveys s');assert.equal(new Date(s.expires_at)-new Date(s.sent_at),7*86400000);
 // Reminder retains its own three-business-day schedule, without this delay.
 await clock(s.reminder_due_at);await q('select public.support_csat_schedule()d');const rem=await claim();assert.equal(rem.kind,'RECORDATORIO');
 await reply('EN_PROCESO');assert.equal(await q('select public.support_csat_prepare($1,$2,$3)d',[rem.id,rem.lease,'a'.repeat(64)]),null);
 const second=await reply('RESUELTO');assert.equal(await claim(),null,'old resolution acceptance cannot release a new survey');
 await notice(second,'ENVIADO',s.reminder_due_at);await clock(new Date(new Date(s.reminder_due_at).getTime()+179999).toISOString());assert.equal(await claim(),null);
 await clock(new Date(new Date(s.reminder_due_at).getTime()+180000).toISOString());assert.equal((await claim()).kind,'INVITACION');
 await db.exec('set role authenticated');await assert.rejects(db.query('select support_private.csat_invitation_ready(1,now())'),/permission denied/);
});

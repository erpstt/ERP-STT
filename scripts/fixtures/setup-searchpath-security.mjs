import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';
export const migration='20261223081059_secure_invoker_helper_search_paths.sql';
export const fingerprints=Object.freeze({
 'public.app_session_id()':'51166d30ef44e1a494b352a377d73def',
 'public.audit_request_ip()':'be4625f8d4af2f94a4dcbda3edee181c',
 'public.audit_primary_key(regclass,jsonb)':'071cc7e20b559582309340948fd0de77',
 'public.reject_audit_mutation()':'30fdf2f474971e35a7f426477ae5153e',
 'public.reject_audit_truncate()':'29ad1752960289d024bb59add2388df4',
 'public.scheduled_report_cutoff(text,timestamp with time zone)':'243a267dd758d3e7b49a7459a757b160'
});
export const targets=Object.freeze(Object.keys(fingerprints));
const callerFingerprints=Object.freeze({
 'capture_row_audit()':'8773839fa0f03e93c4cbd39fb38f1d24',
 'audit_field_is_sensitive(text)':'c2d5a450d1d7018875278cd1338b74c8',
 'audit_redact_jsonb(jsonb)':'fbcc1ba26caf745e1d74cd7a18631b4e'
});
const read=async relative=>{
 const url=new URL(relative,import.meta.url),path=fileURLToPath(url),entry=await lstat(path);
 assert.ok(entry.isFile()&&!entry.isSymbolicLink());assert.equal(await realpath(path),path);return readFile(url,'utf8');
};
export async function isolatedSearchpathDatabase(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const {PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  // The current routines below are exact catalog captures. Only identity and
  // storage collaborators are synthetic; no Auth/session authorization claim.
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create schema auth;grant usage on schema public,auth to anon,authenticated,service_role;
   create function auth.jwt()returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)$$;
   create function public.app_user_id()returns bigint language sql stable as $$select nullif(auth.jwt()->>'synthetic_user_id','')::bigint$$;
   create table public.synthetic_subject(tenant_id bigint,id bigint,value text,password text,primary key(tenant_id,id));
   create table public.synthetic_no_key(value text);
   create table public.synthetic_immutable(id bigint primary key,value text);insert into public.synthetic_immutable values(1,'preserved');
   create table public.synthetic_no_truncate(id bigint);insert into public.synthetic_no_truncate values(1);
   create table public.audit_log(log_id bigint generated always as identity primary key,user_id bigint,action text,module text,entity_type text,entity_id bigint,entity_key text,description text,result text,ip_address inet,session_id text);
   create table public.change_log(change_id bigint generated always as identity primary key,audit_log_id bigint,field_name text,old_value text,new_value text,change_type text);
   create table public.deleted_records(id bigint generated always as identity primary key,original_table_name text,original_record_id bigint,deleted_by_user_id bigint,record_data_json text,module text,audit_log_id bigint);
   create table public.activity_log(id bigint generated always as identity primary key,user_id bigint,activity_type text,path_accessed text);
   alter table public.audit_log enable row level security;alter table public.change_log enable row level security;
   alter table public.deleted_records enable row level security;alter table public.activity_log enable row level security;
   grant select,insert,update,delete on public.synthetic_subject,public.synthetic_immutable to authenticated;
   grant select,truncate on public.synthetic_no_truncate to authenticated;`);
  const captured=JSON.parse(await read('./searchpath-current-functions.json'));
  assert.equal(captured.functions.length,6);assert.equal(captured.auditCallers.length,3);
  // JSON escaped CRLF is intentional: scheduled_report_cutoff has CRLF in its
  // production prosrc. Normalizing the body would lose the reviewed fingerprint.
  for(const item of [...captured.functions,...captured.auditCallers])await db.exec(item.definition+';');
  for(const [signature,expected]of [...Object.entries(fingerprints),...Object.entries(callerFingerprints).map(([name,hash])=>['public.'+name,hash])]){
   assert.equal((await db.query('select md5(prosrc) value from pg_catalog.pg_proc where oid=$1::regprocedure',[signature])).rows[0]?.value,expected,'Exact current body: '+signature);
  }
  for(const signature of targets){
   await db.exec('revoke execute on function '+signature+' from public');
   await db.exec('grant execute on function '+signature+' to '+(signature.includes('scheduled_report_cutoff')?'service_role':'public,anon,authenticated,service_role'));
  }
  await db.exec(`create trigger synthetic_capture after insert or update or delete on public.synthetic_subject for each row execute function public.capture_row_audit();
   create trigger synthetic_immutable_guard before update or delete on public.synthetic_immutable for each row execute function public.reject_audit_mutation();
   create trigger synthetic_truncate_guard before truncate on public.synthetic_no_truncate execute function public.reject_audit_truncate();`);
  return{db,boundary,captured,migrationSql:await read('../../supabase/migrations/'+migration),async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}

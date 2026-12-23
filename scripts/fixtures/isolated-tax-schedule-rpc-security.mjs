import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isolatedRoleTemplateDatabase} from './isolated-role-template-security.mjs';
import {functionsIn} from './setup-audit-raw-security.mjs';
export {assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql,authSession} from './isolated-role-template-security.mjs';

export const migration='20261104090043_secure_tax_calendar_and_scheduled_report_access.sql';
export const targets=['scheduled_report_manage(text,jsonb)','tax_obligation_catalog_manage(text,jsonb)','tax_calendar_manage(text,jsonb)','tax_calendar_document(uuid)'];
const read=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(value=>value.replaceAll('\r\n','\n'));
const digest=(value,algorithm='sha256')=>createHash(algorithm).update(value).digest('hex');
function between(sql,start,end){const first=sql.indexOf(start),last=sql.indexOf(end,first);assert.ok(first>=0&&last>first,'Reviewed schema boundary missing');return sql.slice(first,last);}
function definition(sql,name){const entries=functionsIn(sql).filter(item=>item.name===name);assert.equal(entries.length,1,'One reviewed function required: '+name);return entries[0].sql;}
const functionBody=sql=>sql.slice(sql.indexOf('$$')+2,sql.lastIndexOf('$$'));
const currentScheduleSource={
 catalog:{file:'20260921200000_scheduled_report_catalog.sql',sha256:'2b571e80325deef50f59785ee6e9e59a76cab7461378467714c4f55870330c2d'},
 presentation:{file:'20261104170234_financial_statement_presentation_scheduled_delivery.sql',sha256:'2d0e7416da59e98f194f08fe5f1a605e7588ce9feba6debe297938ce2c0ccdaa'}
};
function currentScheduleDefinition(catalog,presentation,name,index,oldHash,currentHash){
 const original=definition(catalog,name);assert.equal(digest(functionBody(original),'md5'),oldHash,'Reviewed scheduled function baseline changed');
 const patches=[...presentation.matchAll(new RegExp('\\(signatures\\['+index+'\\],\\$old\\$([\\s\\S]*?)\\$old\\$,\\s*\\$new\\$([\\s\\S]*?)\\$new\\$\\)','g'))];
 assert.equal(patches.length,1,'One committed scheduled presentation patch required: '+name);
 const[,needle,replacement]=patches[0];assert.equal(original.split(needle).length,2,'One exact scheduled presentation marker required: '+name);
 const current=original.replace(needle,replacement);assert.equal(digest(functionBody(current),'md5'),currentHash,'Current scheduled function body changed');return current;
}
export async function sourceDefinitions(){
 const calendar=await read('20260927090000_tax_calendar.sql'),catalog=await read('20260928090000_tax_obligation_catalog_and_templates.sql'),schedule=await read('20260921190000_scheduled_reports.sql'),scheduleCatalog=await read(currentScheduleSource.catalog.file),presentation=await read(currentScheduleSource.presentation.file);
 assert.equal(digest(scheduleCatalog),currentScheduleSource.catalog.sha256);assert.equal(digest(presentation),currentScheduleSource.presentation.sha256);
 // Derive only these two current bodies. Do not replay the full presentation
 // migration, install a calculator stub or replace the session/company boundary.
 const scheduleFunctions={
  scheduled_report_manage:currentScheduleDefinition(scheduleCatalog,presentation,'scheduled_report_manage',2,'516639ec0b486ccabb1ea05be1ecf374','b746b8d3f20f130ec65f51849d192d00'),
  scheduled_report_validate_options:currentScheduleDefinition(scheduleCatalog,presentation,'scheduled_report_validate_options',1,'064611a5c82003438e99d38544213fad','bfad5a07d98752394977b08c009196fc')
 };
 return{calendar,catalog,schedule,scheduleCatalog,scheduleFunctions,reviewed:[
  ['scheduled_report_manage(text,jsonb)',scheduleFunctions.scheduled_report_manage],
  ['tax_obligation_catalog_manage(text,jsonb)',definition(catalog,'tax_obligation_catalog_manage')],
  ['tax_calendar_manage(text,jsonb)',definition(calendar,'tax_calendar_manage')],
  ['tax_calendar_document(uuid)',definition(calendar,'tax_calendar_document')],
 ].map(([signature,sql])=>{const body=functionBody(sql);return{signature,sql,body,bodyMd5:digest(body,'md5'),sqlSha256:digest(sql)};})};
}

/** Only synthetic, in-memory PostgreSQL. Actual A06/session/device boundaries and
 * original target bodies/constraints/triggers are installed. Never replays old
 * identity wrappers, Storage setup or reporting-calculation migrations.
 */
export async function isolatedTaxScheduleDatabase({apply=true}={}){
 const db=await isolatedRoleTemplateDatabase();
 try{
  const sources=await sourceDefinitions(),manifest=[];
  const add=async(label,sql)=>{manifest.push({label,bytes:Buffer.byteLength(sql),sha256:digest(sql)});await db.exec(sql);};
  await add('synthetic structural dependencies',`
   create function auth.role()returns text language sql stable as $$select auth.jwt()->>'role'$$;
   create table countries(country_id bigint primary key,name text);
   insert into countries values(1,'Synthetic country one'),(2,'Synthetic country two');
   alter table subsidiaries add column country_id bigint references countries,add column timezone_id bigint default 1 references timezones,add column tax_supervisor_user_id bigint references users;
   update subsidiaries set country_id=case when subsidiary_id=2 then 2 else 1 end;
   alter table timezones add column utc_offset text default 'UTC';
   create table tax_types(tax_type_id bigint primary key,type_name text);
   create table tax_codes(tax_code_id bigint primary key,tax_type_id bigint references tax_types,country_id bigint references countries,code_name text,rate_percentage numeric);
   create table tax_code_subsidiaries(tax_code_id bigint,subsidiary_id bigint);
   create table accounting_books(accounting_book_id bigint primary key,subsidiary_id bigint references subsidiaries,book_name text,is_primary boolean,is_active boolean);
   create table bank_account(bank_account_id bigint primary key,subsidiary_id bigint references subsidiaries,account_number text);
   insert into accounting_books values(1,1,'Synthetic book',true,true),(2,2,'Synthetic foreign book',true,true);
   insert into bank_account values(1,1,'SYNTHETIC-A'),(2,2,'SYNTHETIC-B');
  `);
  await add('actual calendar tables/constraints/indexes/touch triggers',between(sources.calendar,'create table public.tax_calendar_events(',"insert into public.permissions("));
  await add('actual obligation and template tables/constraints/touch triggers',between(sources.catalog,'create table public.tax_obligation_types(', '-- Conserva como punto de partida'));
  await add('actual obligation FK','alter table public.tax_calendar_events add column obligation_type_id uuid references public.tax_obligation_types(id) on delete restrict;');
  for(const item of functionsIn(sources.calendar))if(item.name!=='validate_tax_supervisor'&&item.name!=='tax_calendar_touch_updated_at')await add('calendar function '+item.name,item.sql);
  await add('actual calendar RLS and raw ACL',between(sources.calendar,'alter table public.tax_calendar_events enable row level security;', 'create or replace function public.tax_calendar_local_date('));
  await add('actual calendar function ACL',sources.calendar.slice(sources.calendar.indexOf('revoke all on function public.tax_calendar_has_permission(')));
  for(const item of functionsIn(sources.catalog))await add('catalog function '+item.name,item.sql);
  await add('actual country catalog RLS and raw ACL',between(sources.catalog,'alter table public.tax_obligation_types enable row level security;', 'create or replace function public.tax_obligation_catalog_manage('));
  await add('actual obligation trigger',between(sources.catalog,'drop trigger if exists validate_tax_calendar_obligation_type', 'create or replace function public.tax_calendar_enqueue_recipient('));
  await add('actual catalog function ACL',sources.catalog.slice(sources.catalog.indexOf('revoke all on function public.tax_calendar_country_can(')));

  await add('actual schedule tables/constraints/RLS/raw ACL',between(sources.schedule,'create table public.scheduled_reports(', 'insert into permissions('));
  for(const item of functionsIn(sources.schedule))if(item.name!=='scheduled_report_snapshot')await add('schedule function '+item.name,item.sql);
  await add('actual schedule catalog/constraints/options schema',between(sources.scheduleCatalog,'create table scheduled_report_catalog(', '-- A scoped, trusted worker context'));
  await add('actual schedule prior-function rename and ACL',between(sources.scheduleCatalog,'alter function scheduled_report_manage(text,jsonb)rename', 'create function scheduled_report_manage('));
  for(const name of['scheduled_report_catalog_options','scheduled_report_validate_options','scheduled_report_manage'])await add('current catalog function '+name,sources.scheduleFunctions[name]??definition(sources.scheduleCatalog,name));
  // Match the installed user/worker entrypoint ACLs; report snapshots are outside
  // this fixture, with no fabricated report calculator or SMTP implementation.
  await add('schedule entrypoint ACL model',`do $$declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname like 'scheduled_report_%'loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);end loop;end$$;
   grant execute on function scheduled_report_manage(text,jsonb)to authenticated,service_role;
   grant execute on function scheduled_report_schedule(),scheduled_report_claim(),scheduled_report_begin_send(uuid,uuid),scheduled_report_finish(uuid,uuid,text,text,text)to service_role;`);
  await add('synthetic operational grants and matrix',`
   insert into permissions(code,module,description)values('tax_calendar.view','SYNTHETIC','Synthetic tax view'),('tax_calendar.manage','SYNTHETIC','Synthetic tax manage'),('tax_calendar.file','SYNTHETIC','Synthetic tax file'),('REPORT_SCHEDULE_MANAGE','SYNTHETIC','Synthetic report management');
   insert into role_permissions(role_id,permission_id)select r.role_id,p.permission_id from roles r cross join permissions p where r.role_id in(1,2,3)and p.code in('tax_calendar.view','tax_calendar.manage','tax_calendar.file','REPORT_SCHEDULE_MANAGE');
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)select r,resource,true,r=1,r=2,r=3 from generate_series(1,3)r cross join unnest(array['tax:tax-obligations','tax:tax-calendar','reports:scheduled-reports'])resource;
   insert into tax_obligation_types(id,country_id,code,name)values('10000000-0000-4000-8000-000000000001',1,'DEMO','Synthetic country one obligation'),('10000000-0000-4000-8000-000000000002',2,'DEMO','Synthetic country two obligation');
   insert into tax_calendar_events(id,subsidiary_id,tax_type_code,period,due_date,created_by)values('20000000-0000-4000-8000-000000000001',1,'DEMO','2026-10','2026-10-31',1),('20000000-0000-4000-8000-000000000002',2,'DEMO','2026-10','2026-10-31',1);
   insert into tax_calendar_documents(event_id,storage_path,file_name,mime_type,file_size,uploaded_by)values('20000000-0000-4000-8000-000000000001','1/20000000-0000-4000-8000-000000000001/synthetic.pdf','synthetic.pdf','application/pdf',16,1);
   insert into scheduled_reports(subsidiary_id,owner_id,name,report_kind,frequency,send_time,cutoff_rule,recipients,format,next_run_at)values(1,1,'Synthetic scheduled report','AR','WEEKLY','08:00','SEND_DATE',array['synthetic@example.invalid'],'CSV',now()+interval '1 day'),(2,1,'Synthetic foreign schedule','AR','WEEKLY','08:00','SEND_DATE',array['synthetic@example.invalid'],'CSV',now()+interval '1 day');
  `);
  const baseline=(await db.query(`select p.oid::text,p.oid::regprocedure::text signature,pg_get_function_arguments(p.oid) arguments,pg_get_function_result(p.oid) result,l.lanname language,proowner::text owner,proowner::regrole::text owner_name,provolatile,proisstrict,prosecdef,proparallel,proleakproof,procost,prorows,prosupport::regproc::text support,pronargdefaults,pg_get_expr(proargdefaults,0) defaults,proconfig,proacl::text,prosrc from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=any($1::regprocedure[])order by p.oid`,[targets.map(name=>'public.'+name)])).rows;
  for(const reviewed of sources.reviewed){const actual=(await db.query('select prosrc from pg_proc where oid=$1::regprocedure',['public.'+reviewed.signature])).rows[0].prosrc;assert.equal(digest(actual,'md5'),reviewed.bodyMd5,'Original target body must equal its exact source');}
  if(apply)await db.exec(await read(migration));
  return{db,manifest,baseline,reviewed:sources.reviewed.map(({signature,bodyMd5,sqlSha256})=>({signature,bodyMd5,sqlSha256}))};
 }catch(error){await db.close();throw error;}
}

import assert from 'node:assert/strict';
import{readFile}from'node:fs/promises';
import{createHash}from'node:crypto';
import{setupSalesInvoiceNumberIntegrityIsolated}from'./setup-sales-invoice-number-integrity-isolated.mjs';
const read=async name=>(await readFile(new URL(name,import.meta.url),'utf8')).replaceAll('\r\n','\n');
const migration=name=>read('../../supabase/migrations/'+name);
function definitions(text){
 return [...text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+((?:[a-z_]+\.)?[a-z_]+)\s*\([\s\S]*?\bas\s+(\$[a-z_]*\$)[\s\S]*?\2\s*;/gi)].map(m=>({name:m[1],sql:m[0]}));
}
async function installOne(db,text,name){const matches=definitions(text).filter(f=>f.name===name);assert.equal(matches.length,1,'One real definition: '+name);await db.exec(matches[0].sql);}
async function normalizers(){
 // Execute the exact two pure declarations and their Set dependency, without
 // importing the service's HTTP, permission-cache or credential dependencies.
 const source=await read('../../src/modules/accounting-catalogs/journal-import.service.ts');
 const {default:ts}=await import('typescript');
 const file=ts.createSourceFile('journal-import.service.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const names=['automaticServiceDimensionJournalTypes','normalizeJournalServiceDimensions','normalizeJournalServiceMonths'];
 const nodes=file.statements.filter(node=>ts.isFunctionDeclaration(node)&&names.includes(node.name?.text)||ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>names.includes(d.name.getText(file))));
 assert.equal(nodes.length,3);assert.equal(file.parseDiagnostics.length,0);
 const selected=nodes.map(node=>node.getText(file)).join('\n');
 const javascript=ts.transpileModule(selected,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.equal(javascript.diagnostics.length,0);assert.doesNotMatch(javascript.outputText,/\bimport\s*\(|\bfrom\s*['"]|\bprocess\b|\bfetch\b/);
 const functions=await import('data:text/javascript,'+encodeURIComponent(javascript.outputText));
 return{...functions,sourceSha256:createHash('sha256').update(source).digest('hex'),selectedSha256:createHash('sha256').update(selected).digest('hex')};
}
export async function setupJournalServiceMonthAutoIsolated(){
 const base=await setupSalesInvoiceNumberIntegrityIsolated(),db=base.db;
 try{
  await base.owner();await db.exec('begin');
  const value=base.value,rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  assert.equal(await value("select to_regnamespace('journal_entry_private')is not null value"),true);
  assert.equal(await value("select to_regnamespace('journal_csv_private')is null value"),true);
  const protectedSignatures=['public.next_transaction_number(bigint,bigint)','public.sync_journal_gl_impacts(bigint)','public.save_sales_invoice(jsonb,bigint)','journal_entry_private.create_journal_entry(jsonb)','journal_entry_private.update_journal_entry(bigint,jsonb)','public.create_journal_entry(jsonb)','public.update_journal_entry(bigint,jsonb)','journal_entry_private.assert_access(text)'];
  const fingerprint=()=>rows("select p.oid::int oid,p.oid::regprocedure::text signature,md5(p.prosrc)body,p.prosecdef,p.proconfig,p.proacl::text acl from pg_proc p where p.oid=any($1::regprocedure[])order by p.oid",[protectedSignatures]);
  const protectedBefore=await fingerprint();
  // Complete the real header fields read by the current transaction trigger;
  // omit migration data, reversal APIs and operational backfills.
  const reversalSchema=await migration('20260914090000_pending_invoice_reversals.sql');
  const headerColumns=reversalSchema.match(/alter table journal\n add column if not exists pending_initial_local[\s\S]*?default 'N\/A';/g);assert.equal(headerColumns?.length,1);await db.exec(headerColumns[0]);
  for(const name of ['journal_pending_reversal_status_allowed','journal_pending_reversal_amounts_valid']){const statements=reversalSchema.match(new RegExp('alter table journal add constraint '+name+'[^;]+;','g'));assert.equal(statements?.length,1);await db.exec(statements[0]);}
  const periodSchema=await migration('20261021120000_pending_invoice_annual_reclassification.sql');
  const periodColumns=periodSchema.match(/alter table public\.journal\n  add column if not exists pending_period_type[\s\S]*?on delete restrict;/g);assert.equal(periodColumns?.length,1);await db.exec(periodColumns[0]);
  const periodConstraint=periodSchema.match(/alter table public\.journal\n  add constraint journal_pending_period_type_allowed[\s\S]*?;/g);assert.equal(periodConstraint?.length,1);await db.exec(periodConstraint[0]);
  const transactionDdl=await migration('20260806210000_create_transaction_engine.sql'),journalDdl=await migration('20260806220000_add_accounting_posting_tables.sql');
  assert.match(transactionDdl,/tran_number text not null unique/);assert.match(journalDdl,/journal_number text not null unique/);
  assert.equal(await value("select count(*)::int value from pg_constraint where conrelid in('public.journal'::regclass,'public.\"transaction\"'::regclass)and contype='u'"),0);
  await db.exec('alter table public.\"transaction\"add unique(tran_number);alter table public.journal add unique(journal_number)');
  // These synthetic dimensions satisfy the current pending-account rules.
  await db.exec(`alter table fiscal_periods add column if not exists period_name text;
   insert into fiscal_periods(fiscal_period_id,subsidiary_id,start_date,end_date,is_closed,gl_closed,is_inactive,period_name)
   values(810,1,'2026-11-01','2026-11-30',false,false,false,'Synthetic November');
   insert into chart_accounts(account_id,account_number,account_name,category,accepts_entries,is_inactive,nature,financial_statement)
   values(8601,'113003','Synthetic pending receivable','Activo',true,false,'Deudora','Balance General'),
    (8602,'513011001','Synthetic pending cost','Gasto',true,false,'Deudora','Estado de Resultados'),
    (8603,'224001','Synthetic pending liability','Pasivo',true,false,'Acreedora','Balance General');
   insert into account_subsidiaries values(8601,1,true),(8602,1,true),(8603,1,true);
   insert into transaction_types(transaction_type_id,abbreviation,name)values(8601,'ASI_UTI','Asiento Utilidades'),(8602,'ASI_COS','Costos Pendientes');
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)
   values(1,'accounting:journals',true,true,true,true),(3,'accounting:journals',true,false,false,false)
   on conflict(role_id,resource_key)do update set can_view=excluded.can_view,can_create=excluded.can_create,can_edit=excluded.can_edit,can_delete=excluded.can_delete;
  `);
  // Replace the obsolete allocator fixture with the reviewed real generator,
  // then install only its strict Nov1 wrapper; the existing transaction
  // allocator, sequence guard, sales writers and GL engine are preserved.
  const oldManual=await value("select prosrc value from pg_proc where oid='public.next_manual_journal_number(text,bigint)'::regprocedure");
  assert.match(oldManual,/synthetic_transfer_number/);
  await installOne(db,await migration('20260913130000_fix_manual_journal_number_type.sql'),'public.next_manual_journal_number');
  // The legacy loader intentionally replays definitions/renames only. Apply
  // the original Sep13 definition-only caller patch as well, so protected
  // manual numbering is actually reached instead of the old timestamp fallback.
  const numberingSource=await migration('20260913130000_fix_manual_journal_number_type.sql');
  const callerPatch=numberingSource.match(/do \$\$declare f record; old_source text:[\s\S]*?\nend \$\$;/g);assert.equal(callerPatch?.length,1);
  const creatorSignature='public.create_journal_entry_without_service_month(jsonb)';
  const creatorBefore=await rows('select oid::int oid,proacl::text acl,proconfig,prosecdef from pg_proc where oid=$1::regprocedure',[creatorSignature]);
  const creatorBodyBefore=await value('select prosrc value from pg_proc where oid=$1::regprocedure',[creatorSignature]);assert.match(creatorBodyBefore,/clock_timestamp/);
  const creatorDefinition=await value('select pg_get_functiondef($1::regprocedure)value',[creatorSignature]);await db.exec(creatorDefinition.replaceAll('\r\n','\n'));
  await db.exec(callerPatch[0]);
  assert.deepEqual(await rows('select oid::int oid,proacl::text acl,proconfig,prosecdef from pg_proc where oid=$1::regprocedure',[creatorSignature]),creatorBefore);
  const creatorBody=await value('select prosrc value from pg_proc where oid=$1::regprocedure',[creatorSignature]);
  assert.match(creatorBody,/public\.next_manual_journal_number\(payload->>'journal_type',sid\)/);assert.doesNotMatch(creatorBody,/clock_timestamp|synthetic_transfer_number/);
  const callsiteEvidence={signature:creatorSignature,beforeSha256:createHash('sha256').update(creatorBodyBefore).digest('hex'),afterSha256:createHash('sha256').update(creatorBody).digest('hex'),sourcePatchSha256:createHash('sha256').update(callerPatch[0]).digest('hex'),metadata:creatorBefore,oldTimestampFallbackRemoved:true};
  const activation=await migration('20261101214356_activate_number_sequence_boundary_after_server.sql');
  const wrap=activation.match(/do \$wrap\$[\s\S]*?end \$wrap\$;/g);assert.equal(wrap?.length,1);
  const list=wrap[0].match(/for r in select \*from\(values\n([\s\S]*?)\n \)v\(signature,inner_name,expected_hash\)loop/);assert.ok(list);
  const all=list[1].split('\n').filter(Boolean);assert.equal(all.length,7);
  const selected=all.filter(line=>line.startsWith("('next_manual_journal_number("));assert.equal(selected.length,1);
  await db.exec(wrap[0].replace(list[1],selected[0].replace(/,$/,'')));
  await db.exec('revoke all on function sequence_security_private.runtime_manual_journal_next(text,bigint)from public,anon,authenticated,service_role');
  const allocatorBase=await value("select md5(prosrc)value from pg_proc where oid='sequence_security_private.runtime_manual_journal_next(text,bigint)'::regprocedure");
  assert.equal(allocatorBase,'d947f7e74991f17cc0f5fe354f861bd9');
  await db.exec('create schema banking_csv_private;revoke all on schema banking_csv_private from public,anon,authenticated,service_role');
  await installOne(db,await migration('20261105184055_add_banking_csv_atomic_import.sql'),'banking_csv_private.sha');
  await installOne(db,await migration('20261106234348_automate_check_csv_exchange_rates.sql'),'banking_csv_private.check_rate');
  await db.exec('revoke all on all functions in schema banking_csv_private from public,anon,authenticated,service_role');
  for(const signature of ['public.import_journal_csv_before_automatic_service_month(jsonb,boolean,bigint)','public.import_journal_csv_before_lookup_cache(jsonb,boolean,bigint)','journal_entry_private.import_journal_csv(jsonb,boolean,bigint)','public.import_journal_csv(jsonb,boolean,bigint)']){
   const definition=await value('select pg_get_functiondef($1::regprocedure)value',[signature]);await db.exec(definition.replaceAll('\r\n','\n'));
  }
  // The complete Nov7 migration keeps every source MD5 guard intact. It closes
  // old unconfirmed imports and makes automatic catalog rates authoritative.
  await db.exec(await migration('20261107014747_automate_journal_csv_exchange_rates.sql'));
  const monthMigration=await migration('20261026190000_automatic_journal_service_month.sql');
  for(const name of ['public.automatic_journal_service_month','public.enforce_automatic_journal_service_month','public.refresh_automatic_journal_service_month'])await installOne(db,monthMigration,name);
  const monthRevokes=[...monthMigration.matchAll(/revoke all on function public\.(?:automatic_journal_service_month|enforce_automatic_journal_service_month|refresh_automatic_journal_service_month)\([\s\S]*?from public,anon,authenticated;/g)].map(m=>m[0]);assert.equal(monthRevokes.length,3);
  for(const revoke of monthRevokes)await db.exec(revoke);
  const utilities=await read('../enable-utilities-manual-journals.sql');
  const currentNames=['public.automatic_journal_service_month','public.import_journal_csv_before_automatic_service_month','public.import_journal_csv_before_lookup_cache','public.sync_journal_transaction','public.update_journal_entry','sequence_security_private.runtime_manual_journal_next','journal_entry_private.validate_payload','journal_csv_private.canonical_rows'];
  assert.equal(definitions(utilities).length,13);
  for(const name of currentNames)await installOne(db,utilities,name);
  // Select the eight relevant definitions out of the real fourteen-function
  // COS patch, retaining its original transformations and exact selected count.
  // The synthetic type rows above replace its unrelated production catalog DDL.
  const costs=await migration('20261216233511_add_pending_costs_journal_type.sql');
  const costPatch=costs.match(/do \$patch\$[\s\S]*?end \$patch\$;/g);assert.equal(costPatch?.length,1);
  const pairList=costPatch[0].match(/where \(n.nspname,p.proname\) in \(\n([\s\S]*?)\)\n loop/);assert.ok(pairList);
  const pairs=[...pairList[1].matchAll(/\('([^']+)','([^']+)'\)/g)];assert.equal(pairs.length,14);
  const wanted=pairs.filter(m=>currentNames.includes(m[1]+'.'+m[2]));assert.equal(wanted.length,8);
  const countGuard='if changed<>14 then';assert.equal(costPatch[0].split(countGuard).length,2);
  await db.exec(costPatch[0].replace(pairList[1],wanted.map(m=>m[0]).join(',\n')+'\n ').replace(countGuard,'if changed<>8 then'));
  for(const name of ['20261216235119_restrict_pending_invoice_accounts.sql','20261216235422_restrict_pending_cost_accounts.sql','20261211004829_journal_csv_reimport_voided_references.sql'])await db.exec(await migration(name));
  const changedIntentionallyOid=await value("select 'public.update_journal_entry(bigint,jsonb)'::regprocedure::oid::int value");
  const protectedAfter=await fingerprint();
  assert.deepEqual(protectedAfter.filter(p=>p.oid!==changedIntentionallyOid),protectedBefore.filter(p=>p.oid!==changedIntentionallyOid));
  for(const item of protectedBefore){const after=protectedAfter.find(p=>p.oid===item.oid);assert.ok(after);assert.equal(after.signature,item.signature);assert.equal(after.acl,item.acl);assert.equal(after.prosecdef,item.prosecdef);assert.deepEqual(after.proconfig,item.proconfig);}
  const glCatalog=()=>rows("select t.oid::int oid,t.tgname,t.tgfoid::int function_oid,t.tgtype::int event_mask,t.tgenabled,t.tgattr::text update_attributes,p.proacl::text acl,p.prosrc body from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='public.journal_line'::regclass and t.tgname='journal_line_gl_impact_sync'and not t.tgisinternal");
  const glBefore=await glCatalog();assert.equal(glBefore.length,1);assert.equal(glBefore[0].event_mask,29);assert.equal(glBefore[0].tgenabled,'O');
  const lookup=await migration('20261026194500_optimize_journal_csv_lookups.sql');
  const triggerFunction=definitions(lookup).find(f=>f.name==='public.sync_journal_gl_impacts_trigger');assert.ok(triggerFunction);
  const expectedGlBody=triggerFunction.sql.match(/\bas\s+(\$[a-z_]*\$)([\s\S]*)\1\s*;$/i);assert.ok(expectedGlBody);
  assert.equal(glBefore[0].body.replaceAll('\r\n','\n'),expectedGlBody[2]);
  const monthTriggers=[...monthMigration.matchAll(/create trigger (?:enforce|refresh)_automatic_journal_service_month_trigger[\s\S]*?execute function public\.[a-z_]+\(\);/g)].map(m=>m[0]);assert.equal(monthTriggers.length,2);
  assert.equal(await value("select count(*)::int value from pg_trigger where not tgisinternal and tgname in('enforce_automatic_journal_service_month_trigger','refresh_automatic_journal_service_month_trigger')"),0);
  for(const trigger of monthTriggers)await db.exec(trigger);
  assert.deepEqual(await glCatalog(),glBefore);
  assert.equal(await value("select count(*)::int value from pg_trigger where not tgisinternal and tgrelid='public.journal'::regclass and tgfoid='public.sync_journal_transaction()'::regprocedure"),0);
  assert.equal(await value("select count(*)::int value from pg_trigger where not tgisinternal and tgrelid='public.journal'::regclass and tgname='journal_transaction_sync'"),0);
  const headerFingerprint=()=>rows("select oid::int oid,md5(prosrc)body,proacl::text acl,proconfig,prosecdef from pg_proc where oid='public.sync_journal_transaction()'::regprocedure");const headerBefore=await headerFingerprint();
  const headerSource=await read('./opening-balance-journal-trigger.sql');
  const headerBinding=headerSource.match(/CREATE TRIGGER journal_transaction_sync BEFORE INSERT OR UPDATE ON public\.journal FOR EACH ROW EXECUTE FUNCTION sync_journal_transaction\(\);/g);assert.equal(headerBinding?.length,1);await db.exec(headerBinding[0]);
  assert.equal(await value("select count(*)::int value from pg_trigger where not tgisinternal and tgrelid='public.journal'::regclass and tgname='journal_transaction_sync'and tgfoid='public.sync_journal_transaction()'::regprocedure and tgtype=23 and tgenabled='O'"),1);
  assert.deepEqual(await headerFingerprint(),headerBefore);assert.deepEqual(await glCatalog(),glBefore);
  const schemaEvidence=await assertRuntimeSchema(db);
  const normalizer=await normalizers();
  const automaticTypes=['ASI_DIA','ASI_NOM','ASI_LIQ','ASI_UTI','ASI_COS'];
  const names=new Map((await rows("select abbreviation,name from transaction_types where abbreviation=any($1::text[])",[[...automaticTypes,'ASI_PEN']])).map(r=>[r.abbreviation,r.name]));
  assert.equal(names.size,6);
  const lines=(kind='ASI_DIA',months=['1999-01','1999-02','1999-03'])=>[0,1,2].map((index)=>({
   account_id:kind==='ASI_COS'?(index===0?8602:8603):(index===0?8601:403),debit:index===0?10:0,credit:index===1?4:index===2?6:0,
   tax_code_id:'',tax_rate:'',gross_amount:index===0?10:index===1?4:6,service_month:months[index],...(kind==='ASI_PEN'?{service_country_id:1}:{}),note:'Synthetic service dimension line',
   entity_type:'',entity_id:'',department_id:'',class_id:'',cost_center_id:'',financial_creditor_id:'',related_company_id:''
  }));
  const payload=(kind='ASI_DIA',month='2026-10',months)=>({journal_type:names.get(kind),journal_date:month+'-15',fiscal_period_id:month==='2026-10'?10:810,currency_id:1,exchange_rate:1,memo:'Synthetic isolated service month '+kind,lines:lines(kind,months)});
  const csvRows=(kind='ASI_DIA',reference='SYNTHETIC-CSV-'+kind)=>[0,1,2].map(index=>({
   asiento_referencia:reference,tipo_asiento:kind,fecha:'2026-10-15',moneda:'USD',tipo_cambio:'987.654321',nota_asiento:'Synthetic service month CSV',
   numero_cuenta:kind==='ASI_COS'?(index===0?'513011001':'224001'):(index===0?'113003':'413001'),
   debito:index===0?'10.00':'0.00',credito:index===0?'0.00':index===1?'4.00':'6.00',nota_linea:'Synthetic CSV line '+index,
   mes_servicio:kind==='ASI_PEN'?'2023-0'+(index+1):'1999-0'+(index+1),pais_servicio:'ID:1',
   entidad:'',nombre:'',departamento:'',centro_costos:'',clase:'',acreedor_financiero:'',compania_relacionada:''
  }));
  const tables=['journal','journal_line','gl_impact','transaction','journal_support','number_sequences','sequence_security_private.contexts','journal_csv_imports','journal_csv_private.imports','journal_csv_private.documents','invoice','sales_invoice_line','customer_payment','customer_payment_application','bank_account','bank_transaction'];
  const snapshot=async()=>{await base.owner();const result={};for(const table of tables){const qualified=table.includes('.')?table:'public."'+table+'"';result[table]=(await db.query('select count(*)::int count,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from '+qualified+' t')).rows[0];}return result;};
  async function stored(id){
   await base.owner();const header=(await rows("select j.journal_id,j.journal_number,j.journal_type,j.transaction_id,j.subsidiary_id,j.exchange_rate::text exchange_rate,to_char(j.journal_date,'YYYY-MM')as service_month,t.tran_number,tt.abbreviation transaction_abbreviation from journal j left join public.\"transaction\"t using(transaction_id)left join transaction_types tt using(transaction_type_id)where j.journal_id=$1",[id]))[0];
   assert.ok(header);const lineRows=await rows('select service_month,service_country_id,account_id,debit::text,credit::text from journal_line where journal_id=$1 order by journal_line_id',[id]);
   const gl=(await rows('select count(*)::int count,coalesce(sum(debit_amount),0)::text debit,coalesce(sum(credit_amount),0)::text credit from gl_impact where transaction_id=$1',[header.transaction_id]))[0];
   return{header,lines:lineRows,gl};
  }
  const preview=rows=>value('select journal_csv_preview($1::jsonb,1)value',[rows]);
  const importCsv=(rows,proof)=>value('select journal_csv_import($1::jsonb,1,$2::jsonb,$3,$4)value',[rows,proof.context,proof.fingerprint,proof.validationDigest]);
  await base.owner();await db.exec('commit');
  return{...base,rows,payload,csvRows,snapshot,stored,normalizer,schemaEvidence,callsiteEvidence,automaticTypes,tables,glCatalog,glBefore,protectedBefore,protectedAfter,
   create:p=>value('select create_journal_entry($1::jsonb)value',[p]),
   update:(id,p)=>value('select update_journal_entry($1,$2::jsonb)value',[id,p]),preview,importCsv};
 }catch(error){await base.close();throw error;}
}

// A separate sequential database proves only the target predicate/idempotence
// of the historical UPDATE. It has no identity, writers or financial engines.
// This is not acceptance of the historical metadata-only operational repair.
export async function journalServiceMonthBackfillTargetContract(){
 const{isolatedBudgetControlRuntime}=await import('./isolated-budget-control-runtime.mjs');
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const{PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  const source=await migration('20261026190000_automatic_journal_service_month.sql');
  const selected=source.match(/update public\.journal_line line\nset service_month=to_char\(entry\.journal_date,'YYYY-MM'\)[\s\S]*?and line\.service_month is distinct from to_char\(entry\.journal_date,'YYYY-MM'\);/g);assert.equal(selected?.length,1);
  assert.doesNotMatch(selected[0],/disable|enable trigger|create|alter/i);
  await db.exec(`create table transaction_types(transaction_type_id bigint primary key,abbreviation text,name text);
   create table journal(journal_id bigint primary key,journal_number text,journal_date date,journal_type text);
   create table journal_line(journal_line_id bigint primary key,journal_id bigint,service_month text);
   create table synthetic_metadata_updates(line_id bigint);
   create function synthetic_metadata_sentinel()returns trigger language plpgsql as $$begin insert into synthetic_metadata_updates values(new.journal_line_id);return new;end$$;
   create trigger synthetic_metadata_active after update on journal_line for each row execute function synthetic_metadata_sentinel();
   insert into transaction_types values(1,'ASI_DIA','Day'),(2,'ASI_NOM','Payroll'),(3,'ASI_LIQ','Settlement'),(4,'ASI_PEN','Pending'),(5,'ASI_UTI','Utilities'),(6,'ASI_COS','Pending costs');
   insert into journal values(1,'ASI_DIA-1','2026-10-15','Day'),(2,'ASI_NOM-2','2026-10-15','Payroll'),(3,'ASI_LIQ-3','2026-10-15','Settlement'),
    (4,'ASI_DIA-4','2026-10-15','Pending'),(5,'OPEN-5','2026-10-15','APERTURA'),(6,'ASI_DIA-6','2026-10-15','Unknown historical type'),
    (7,'ASI_UTI-7','2026-10-15','Utilities'),(8,'ASI_COS-8','2026-10-15','Pending costs'),(9,'ASI_DIA-9','2026-10-15','Day');
   insert into journal_line select journal_id,journal_id,case when journal_id=9 then'2026-10'else'1900-01'end from journal;
  `);
  const rows=async sql=>(await db.query(sql)).rows;
  await db.exec(selected[0]);
  const after=await rows('select *from journal_line order by journal_line_id');
  assert.deepEqual(after.filter(r=>r.service_month==='2026-10').map(r=>r.journal_line_id),[1,2,3,6,9]);
  const touched=await rows('select line_id from synthetic_metadata_updates order by line_id');assert.deepEqual(touched.map(r=>r.line_id),[1,2,3,6]);
  await db.exec(selected[0]);assert.deepEqual(await rows('select *from journal_line order by journal_line_id'),after);assert.deepEqual(await rows('select line_id from synthetic_metadata_updates order by line_id'),touched);
  assert.deepEqual(await rows("select tgenabled from pg_trigger where tgname='synthetic_metadata_active'"),[{tgenabled:'O'}]);
  return{status:'PASS',scope:'UPDATE target predicate and idempotence only; no historical DDL, trigger suppression, financial GL or operational repair acceptance',targetIds:[1,2,3,6],preservedIds:[4,5,7,8,9],sentinelAlwaysEnabled:true,sqlSha256:createHash('sha256').update(selected[0]).digest('hex')};
 }finally{try{if(db)await db.close();}finally{await boundary.close();}}
}

async function assertRuntimeSchema(db){
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const functions=await rows(`select n.nspname,p.proname,pg_get_functiondef(p.oid)definition
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where(n.nspname='public'and(p.proname~'^(create|update)_journal_entry' or p.proname in('sync_journal_transaction','sync_journal_gl_impacts','sync_journal_gl_impacts_trigger','import_journal_csv_before_automatic_service_month','import_journal_csv_before_lookup_cache')))
   or n.nspname='journal_entry_private'or n.nspname='journal_csv_private'
   or(n.nspname='sequence_security_private'and p.proname like'runtime_%')`);
 const required=new Map();
 const requireFields=(table,fields)=>{const set=required.get(table)||new Set();for(const field of fields){assert.match(field,/^[a-z_]+$/);set.add(field);}required.set(table,set);};
 for(const fn of functions){
  for(const match of fn.definition.matchAll(/insert into\s+((?:[a-z_]+\.)?(?:"transaction"|[a-z_]+))\s*\(([^)]+)\)/gi)){
   const target=match[1].replaceAll('"','').replace(/^public\./,'');requireFields(target,match[2].split(',').map(s=>s.trim()));
  }
  if(fn.nspname==='public'&&fn.proname==='sync_journal_transaction')requireFields('journal',[...fn.definition.matchAll(/\b(?:new|old)\.([a-z_]+)/gi)].map(m=>m[1]));
 }
 requireFields('journal_line',['service_month','service_country_id']);
 const checked=[];
 for(const[table,fields]of required){
  const relation=table==='transaction'?'public."transaction"':table.includes('.')?table:'public.'+table;
  const actual=await rows('select attname from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped',[relation]);
  const present=new Set(actual.map(row=>row.attname));for(const field of fields)assert.ok(present.has(field),'Runtime column '+relation+'.'+field);
  checked.push({table:relation,requiredColumns:[...fields].sort()});
 }
 const keys=await rows("select conrelid::regclass::text relation,pg_get_constraintdef(oid)definition from pg_constraint where conrelid in('public.journal'::regclass,'public.\"transaction\"'::regclass)and contype='u'order by conrelid");
 assert.equal(keys.length,2);assert.ok(keys.some(r=>r.definition==='UNIQUE (tran_number)'));assert.ok(keys.some(r=>r.definition==='UNIQUE (journal_number)'));
 const documentKeys=await rows("select pg_get_constraintdef(oid)definition from pg_constraint where conrelid='journal_csv_private.documents'::regclass and contype='p'");assert.deepEqual(documentKeys,[{definition:'PRIMARY KEY (subsidiary_id, reference_hash)'}]);
 const sequenceKeys=await rows("select pg_get_indexdef(indexrelid)definition,pg_get_expr(indpred,indrelid)predicate from pg_index where indrelid='public.number_sequences'::regclass and indisunique");
 assert.ok(sequenceKeys.some(r=>/\(transaction_type_id, subsidiary_id\)/.test(r.definition)&&/scope_type = 'Transacción'::text/.test(r.predicate)));
 const triggers=await rows(`select t.tgname,t.tgtype::int event_mask,t.tgenabled,c.relname relation,p.proname function_name,
  array(select a.attname::text from pg_attribute a where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr)order by a.attname)update_columns
  from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal
  and t.tgname in('enforce_automatic_journal_service_month_trigger','refresh_automatic_journal_service_month_trigger')order by t.tgname`);
 assert.deepEqual(triggers,[
  {tgname:'enforce_automatic_journal_service_month_trigger',event_mask:23,tgenabled:'O',relation:'journal_line',function_name:'enforce_automatic_journal_service_month',update_columns:['journal_id','service_month']},
  {tgname:'refresh_automatic_journal_service_month_trigger',event_mask:17,tgenabled:'O',relation:'journal',function_name:'refresh_automatic_journal_service_month',update_columns:['journal_date','journal_number','journal_type']}
 ]);
 return{functionsInspected:functions.length,columns:checked,keys,sequenceKeys,monthTriggers:triggers,scope:'Required runtime columns, conflict keys and bindings; not a complete production schema or 77-constraint mirror'};
}

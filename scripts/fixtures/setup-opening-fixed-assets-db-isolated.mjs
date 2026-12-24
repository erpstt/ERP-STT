import assert from 'node:assert/strict';
import{readFile}from'node:fs/promises';
import{createHash}from'node:crypto';
import{isolatedFixedAssetOperatorRuntime}from'./isolated-fixed-asset-operator-runtime.mjs';
const read=async file=>(await readFile(new URL(file,import.meta.url),'utf8')).replaceAll('\r\n','\n');
const migration=name=>read('../../supabase/migrations/'+name);
const sha=text=>createHash('sha256').update(text).digest('hex');
const definitions=text=>[...text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+((?:[a-z_]+\.)?[a-z_]+)\s*\([\s\S]*?\bas\s+(\$[a-z_]*\$)[\s\S]*?\2\s*;/gi)].map(m=>({name:m[1],sql:m[0]}));
async function installOne(db,text,name){const found=definitions(text).filter(f=>f.name===name);assert.equal(found.length,1,'One actual function: '+name);await db.exec(found[0].sql);}
function exact(text,pattern,label){const found=text.match(pattern);assert.equal(found?.length,1,label);return found[0];}
export async function setupOpeningFixedAssetsDbIsolated(){
 const runtime=await isolatedFixedAssetOperatorRuntime();let db;
 try{
  db=await runtime.createDatabase('opening');
  const[{installAccessAdminSecurity},{installSessionBoundarySecurity},{assumeSecurityUser}]=await Promise.all([
   import('./setup-access-admin-security.mjs'),import('./setup-session-boundary-security.mjs'),import('./isolated-security-user-db-test.mjs')
  ]);
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const value=async(sql,args=[])=>(await rows(sql,args))[0]?.value;
  const owner=()=>db.exec('reset role');
  const fingerprint=()=>rows(`select p.oid::int oid,n.nspname,p.proname,md5(p.prosrc)body,p.proacl::text acl,p.proconfig,p.prosecdef
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('opening_balance_private','pending_cost_private')
    or p.oid in('public.sync_journal_gl_impacts(bigint)'::regprocedure,'asset_posting_private.run_fixed_asset_depreciation(date,jsonb)'::regprocedure)
   order by p.oid`);
  const reviewedMetadata=[
   {signature:'public.opening_balance_post_before_opening_pending(bigint)',body:'f9b8a7df21bd5aa22bc8db38cbaac3b6',config:['search_path=public, pg_temp'],authenticated:false},
   {signature:'public.opening_fixed_asset_reconciliation(bigint)',body:'077cb119796c6bb72c84c15034671132',config:['search_path=public'],authenticated:false},
   {signature:'public.opening_balance_post(bigint)',body:'958be6023a01da633c0ceb47a7f1c455',config:['search_path=pg_catalog, public, pg_temp'],authenticated:true},
   {signature:'opening_balance_private.opening_balance_post(bigint)',body:'291f2388ea53500ea69c78c87ad098e5',config:['search_path=public, pg_temp'],authenticated:false}
  ];
  const metadataEvidence=[];
  for(const expected of reviewedMetadata){
   const actual=(await rows('select oid::int oid,md5(replace(prosrc,chr(13)||chr(10),chr(10)))body,proconfig,prosecdef,proacl::text acl from pg_proc where oid=$1::regprocedure',[expected.signature]))[0];assert.ok(actual);assert.equal(actual.body,expected.body,expected.signature);assert.equal(actual.prosecdef,true);assert.deepEqual(actual.proconfig,expected.config);
   for(const role of ['anon','authenticated','service_role'])assert.equal(await value('select has_function_privilege($1,$2,\'execute\')value',[role,expected.signature]),role==='authenticated'&&expected.authenticated);
   metadataEvidence.push({signature:expected.signature,...actual});
  }
  const protectedBefore=await fingerprint();
  await installAccessAdminSecurity(db);await installSessionBoundarySecurity(db);
  await db.exec(await read('./consolidation-internal-gate-current.sql'));
  await db.exec('begin');
  const retirement=await migration('20261102014321_activate_legacy_authorization_retirement_after_server.sql');
  const optionSignature='public.opening_balance_options_before_opening_pending()';
  const optionDefinition=await value('select pg_get_functiondef($1::regprocedure)value',[optionSignature]);await db.exec(optionDefinition.replaceAll('\r\n','\n'));
  const optionPatch=retirement.split('\n').filter(line=>line.startsWith('do $patch$')&&line.includes("oid='"+optionSignature+"'::regprocedure"));assert.equal(optionPatch.length,1);await db.exec(optionPatch[0]);
  for(const statement of ["delete from public.role_access_matrix where resource_key='legacy:all';","alter table public.role_access_matrix add constraint no_legacy_authorization check(resource_key<>'legacy:all');"]){assert.equal(retirement.split('\n').filter(line=>line===statement).length,1);await db.exec(statement);}
  await db.exec("update subsidiaries set name='Synthetic opening asset company '||subsidiary_id");
  const assume=(user=1,role=1,company=1,device=user)=>assumeSecurityUser(db,user,role,company,device);
  // The real transaction key is inherited. Complete only the matching journal
  // key absent from this synthetic base, retaining the production constraint.
  assert.equal(await value("select count(*)::int value from pg_constraint where conrelid='public.\"transaction\"'::regclass and contype='u'and pg_get_constraintdef(oid)='UNIQUE (tran_number)'"),1);
  assert.equal(await value("select count(*)::int value from pg_constraint where conrelid='public.journal'::regclass and contype='u'"),0);
  assert.match(await migration('20260806220000_add_accounting_posting_tables.sql'),/journal_number text not null unique/);
  await db.exec('alter table public.journal add unique(journal_number)');
  assert.equal(await value('select count(*)::int value from number_sequences'),0);
  await db.exec(`alter table number_sequences add column entity_key text,
   alter column prefix type varchar(30),alter column suffix type varchar(30),
   alter column current_number set not null,alter column current_number set default 0,
   alter column padding_length type smallint,alter column padding_length set not null,alter column padding_length set default 6,
   alter column scope_type set not null,alter column allow_manual_update set not null,alter column allow_manual_update set default false,
   add check(current_number>=0),add check(padding_length between 1 and 20),
   add foreign key(transaction_type_id)references transaction_types on delete cascade,
   add foreign key(subsidiary_id)references subsidiaries on delete cascade;
   create unique index isolated_opening_asset_entity_sequence on number_sequences(entity_key)where scope_type='Entidad';
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(1,'core:number-sequences',true,true,true,true),(3,'core:number-sequences',true,false,false,false);
  `);
  await db.exec(await migration('20261101213845_secure_number_sequence_catalog.sql'));
  const sequencePatch=retirement.split('\n').filter(line=>line.startsWith('do $patch$')&&line.includes("oid='sequence_security_private.allowed(text)'::regprocedure"));assert.equal(sequencePatch.length,1);await db.exec(sequencePatch[0]);
  const numbering=await migration('20260913130000_fix_manual_journal_number_type.sql');
  assert.match(await value("select prosrc value from pg_proc where oid='public.next_manual_journal_number(text,bigint)'::regprocedure"),/synthetic_transfer_number/);
  await installOne(db,numbering,'public.next_manual_journal_number');
  const callerSignature='public.create_journal_entry_without_service_month(jsonb)';
  const callerMetadata=await rows('select oid::int oid,proacl::text acl,proconfig,prosecdef from pg_proc where oid=$1::regprocedure',[callerSignature]);
  const callerBefore=await value('select prosrc value from pg_proc where oid=$1::regprocedure',[callerSignature]);assert.match(callerBefore,/clock_timestamp/);
  const callerDefinition=await value('select pg_get_functiondef($1::regprocedure)value',[callerSignature]);await db.exec(callerDefinition.replaceAll('\r\n','\n'));
  const callerPatch=exact(numbering,/do \$\$declare f record; old_source text:[\s\S]*?\nend \$\$;/g,'First definition-only Sep13 caller patch');await db.exec(callerPatch);
  const callerAfter=await value('select prosrc value from pg_proc where oid=$1::regprocedure',[callerSignature]);assert.match(callerAfter,/public\.next_manual_journal_number\(payload->>'journal_type',sid\)/);assert.doesNotMatch(callerAfter,/clock_timestamp|synthetic_transfer_number/);
  assert.deepEqual(await rows('select oid::int oid,proacl::text acl,proconfig,prosecdef from pg_proc where oid=$1::regprocedure',[callerSignature]),callerMetadata);
  const activation=await migration('20261101214356_activate_number_sequence_boundary_after_server.sql');
  await db.exec(exact(activation,/create function sequence_security_private\.guard\(\)[\s\S]*?end \$guard\$;/g,'Original sequence guard'));
  const nextDefinition=await value("select pg_get_functiondef('public.next_transaction_number(bigint,bigint)'::regprocedure)value");await db.exec(nextDefinition.replaceAll('\r\n','\n'));
  const wrap=exact(activation,/do \$wrap\$[\s\S]*?end \$wrap\$;/g,'Original runtime wrapper generator');
  const list=wrap.match(/for r in select \*from\(values\n([\s\S]*?)\n \)v\(signature,inner_name,expected_hash\)loop/);assert.ok(list);
  const all=list[1].split('\n').filter(Boolean);assert.equal(all.length,7);
  const selected=all.filter(line=>line.startsWith("('next_transaction_number(")||line.startsWith("('next_manual_journal_number("));assert.equal(selected.length,2);
  await db.exec(wrap.replace(list[1],selected.map(line=>line.replace(/,$/,'')).join(',\n')));
  await db.exec(exact(activation,/create trigger sequence_boundary_guard[^;]+;/g,'Original sequence trigger'));
  const acl=exact(activation,/do \$acl\$[\s\S]*?end \$acl\$;/g,'Original sequence table ACL');
  const nativeStart=acl.indexOf(' foreach s in array');assert.ok(nativeStart>0);
  const identityRevoke=exact(acl,/execute format\('revoke all on sequence %s from public,anon,authenticated,service_role',pg_get_serial_sequence\('public\.number_sequences','sequence_id'\)\);/g,'Original sequence identity revoke');
  await db.exec(acl.slice(0,nativeStart)+identityRevoke+'\nend $acl$;');
  await db.exec('revoke all on all functions in schema sequence_security_private from public,anon,authenticated,service_role;grant execute on function sequence_security_private.visible(public.number_sequences)to authenticated;');
  const runtimeBodies=await rows("select proname,md5(prosrc)body from pg_proc where pronamespace='sequence_security_private'::regnamespace and proname like'runtime_%'order by proname");
  assert.deepEqual(runtimeBodies.map(r=>r.body).sort(),['a11bbe0d1a12107a60f7d213ef2e08e9','d947f7e74991f17cc0f5fe354f861bd9'].sort());
  const glCatalogue=()=>rows("select t.oid::int oid,t.tgname,t.tgfoid::int function_oid,t.tgtype::int event_mask,t.tgenabled,p.prosrc body,p.proacl::text acl from pg_trigger t join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal and t.tgrelid='public.journal_line'::regclass and t.tgname='journal_line_gl_impact_sync'");
  const glBefore=await glCatalogue();assert.equal(glBefore.length,1);assert.equal(glBefore[0].event_mask,29);assert.equal(glBefore[0].tgenabled,'O');
  const headerCatalogue=()=>rows("select t.oid::int oid,t.tgname,t.tgfoid::int function_oid,t.tgtype::int event_mask,t.tgenabled,p.proacl::text acl,p.proconfig,p.prosecdef from pg_trigger t join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal and t.tgrelid='public.journal'::regclass and t.tgname='journal_transaction_sync'");
  const headerBefore=await headerCatalogue();assert.equal(headerBefore.length,1);assert.equal(headerBefore[0].event_mask,23);assert.equal(headerBefore[0].tgenabled,'O');
  const utilities=await read('../enable-utilities-manual-journals.sql');assert.equal(definitions(utilities).length,13);
  const updatedNames=['public.sync_journal_transaction','sequence_security_private.runtime_manual_journal_next'];
  for(const name of updatedNames)await installOne(db,utilities,name);
  const costType=await migration('20261216233511_add_pending_costs_journal_type.sql');
  const costPatch=exact(costType,/do \$patch\$[\s\S]*?end \$patch\$;/g,'Current COS function-only patch');
  const pairs=costPatch.match(/where \(n.nspname,p.proname\) in \(\n([\s\S]*?)\)\n loop/);assert.ok(pairs);
  const allPairs=[...pairs[1].matchAll(/\('([^']+)','([^']+)'\)/g)];assert.equal(allPairs.length,14);
  const relevant=allPairs.filter(m=>updatedNames.includes(m[1]+'.'+m[2]));assert.equal(relevant.length,2);assert.equal(costPatch.split('if changed<>14 then').length,2);
  await db.exec(costPatch.replace(pairs[1],relevant.map(m=>m[0]).join(',\n')+'\n ').replace('if changed<>14 then','if changed<>2 then'));
  assert.deepEqual(await glCatalogue(),glBefore);assert.deepEqual(await headerCatalogue(),headerBefore);
  const disposal=await migration('20261119200000_asset_disposal_accounting.sql');
  assert.equal(await value("select count(*)::int value from pg_attribute where attrelid='public.asset_depreciation'::regclass and attname='disposal_cut_monthly'and not attisdropped"),0);
  await db.exec(exact(disposal,/alter table public\.asset_depreciation add column disposal_cut_monthly numeric;/g,'Actual cut column'));
  assert.equal(await value("select to_regprocedure('public.run_fixed_asset_depreciation_before_disposal(date,jsonb)')is null value"),true);
  await db.exec(exact(disposal,/alter function public\.run_fixed_asset_depreciation\(date,jsonb\) rename to run_fixed_asset_depreciation_before_disposal;/g,'Actual runner rename'));
  await installOne(db,disposal,'public.run_fixed_asset_depreciation');
  await db.exec(exact(disposal,/revoke all on function public\.run_fixed_asset_depreciation_before_disposal\(date,jsonb\),public\.run_fixed_asset_depreciation\(date,jsonb\) from public,anon,authenticated,service_role;/g,'Actual runner ACL'));
  await db.exec(exact(disposal,/grant execute on function public\.run_fixed_asset_depreciation\(date,jsonb\) to authenticated;/g,'Actual public runner grant'));
  const followup=await migration('20261119221000_asset_disposal_followup_guards.sql');
  await db.exec(exact(followup,/do \$\$declare body text;patched text;begin[\s\S]*?end\$\$;/g,'Original cut month follow-up only'));
  assert.equal(await value('select count(*)::int value from asset_depreciation where disposal_cut_monthly is not null'),0);
  const protectedAfter=await fingerprint();assert.deepEqual(protectedAfter,protectedBefore);
  assert.deepEqual(await glCatalogue(),glBefore);assert.deepEqual(await headerCatalogue(),headerBefore);
  // Foreign currency is explicitly enabled for the synthetic company. GL rows
  // supply local/original amounts; current SQL freezes their ratio. The spot
  // seed below does not establish that this GL path consulted the rate catalog.
  await db.exec("insert into subsidiary_currencies(subsidiary_id,currency_id)select 1,2 where not exists(select 1 from subsidiary_currencies where subsidiary_id=1 and currency_id=2)");
  assert.equal(await value("select count(*)::int value from exchange_rates where from_currency_id=2 and to_currency_id=1 and effective_date='2026-09-30'"),0);
  await db.exec("insert into exchange_rates(from_currency_id,to_currency_id,effective_date,spot_rate)values(2,1,'2026-09-30',2.5)");
  await db.exec("insert into role_permissions(role_id,permission_id)select 1,p.permission_id from permissions p where p.code='accounting:journal:reverse'and not exists(select 1 from role_permissions rp where rp.role_id=1 and rp.permission_id=p.permission_id)");
  const assetPayload=(overrides={})=>({sourceRow:2,assetNumber:'AUTO',name:'Synthetic isolated opening asset',categoryCode:'CAT1',serial:'SYNTHETIC-OPENING-ASSET',description:'Synthetic traceability',purchaseDate:'2026-06-01',serviceDate:'2026-06-01',cost:'1200',accumulatedDepreciation:'120',bookValue:'1080',depreciatedMonths:'1',location:'1',departmentType:'',department:'',costCenter:'',className:'',status:'ACTIVO',currency:'USD',note:'Synthetic opening history',...overrides});
  const ledgerRows=(cost='1200',accumulated='120')=>[
   {sourceType:'GL',sourceRow:2,account:'1500',currency:'USD',debit:cost,credit:'',note:'Synthetic PPE opening'},
   {sourceType:'GL',sourceRow:3,account:'1590',currency:'USD',debit:'',credit:accumulated,note:'Synthetic accumulated opening'},
   {sourceType:'GL',sourceRow:4,account:'319999',currency:'USD',debit:'',credit:String(Number(cost)-Number(accumulated)),note:'Synthetic opening equity'}
  ];
  const payload=(overrides={})=>({expectedSubsidiaryId:1,openingDate:'2026-09-30',loadType:'MID_YEAR',transitionAccountId:501,rows:ledgerRows(),assets:[assetPayload()],pending:[],banks:[],costs:[],...overrides});
  const fxRows=()=>[
   {sourceType:'GL',sourceRow:5,account:'319999',currency:'CRC',debit:'25',credit:'0',debitFx:'10',creditFx:'0',note:'Synthetic foreign opening debit'},
   {sourceType:'GL',sourceRow:6,account:'319999',currency:'CRC',debit:'0',credit:'25',debitFx:'0',creditFx:'10',note:'Synthetic foreign opening credit'}
  ];
  const validate=p=>value('select public.opening_balance_validate($1::jsonb)value',[p]);
  const preview=id=>value('select public.opening_balance_preview($1)value',[id]);
  const post=id=>value('select public.opening_balance_post($1)value',[id]);
  const reverse=id=>value('select public.opening_balance_reverse($1)value',[id]);
  const depreciationPreview=date=>value('select public.fixed_asset_depreciation_preview($1::date)value',[date]);
  const depreciate=(date,ids)=>value('select public.run_fixed_asset_depreciation($1::date,$2::jsonb)value',[date,ids]);
  const tables=['opening_balance_runs','opening_balance_lines','opening_fixed_asset_lines','asset','asset_depreciation','journal','journal_line','gl_impact','transaction','activos_fijos_propuestas','fixed_asset_proposal_allocation','number_sequences','sequence_security_private.contexts','invoice','sales_invoice_line','bank_account','bank_transaction','asset_category','fiscal_periods','account_subsidiaries','currencies','subsidiary_currencies','subsidiaries','exchange_rates','locations'];
  const snapshot=async()=>{await owner();const result={};for(const table of tables){const qualified=table.includes('.')?table:'public."'+table+'"';result[table]=(await db.query('select count(*)::int count,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from '+qualified+' t')).rows[0];}return result;};
  async function stored(id){
   await owner();const run=(await rows('select *from opening_balance_runs where id=$1',[id]))[0];assert.ok(run);
   const journal=(await rows('select j.journal_id,j.transaction_id,j.journal_number,j.journal_type,j.fiscal_period_id,j.journal_date::text,j.status,j.total_debit::text,j.total_credit::text,t.tran_number from journal j join public."transaction"t using(transaction_id)where j.journal_id=$1',[run.journal_id]))[0];
   const assets=await rows('select *from asset where opening_run_id=$1 order by asset_id',[id]);
   const history=await rows('select *from asset_depreciation where opening_run_id=$1 order by depreciation_id',[id]);
   const staged=await rows('select *from opening_fixed_asset_lines where run_id=$1 order by id',[id]);
   const lines=journal?await rows('select *from journal_line where journal_id=$1 order by journal_line_id',[journal.journal_id]):[];
   const gl=journal?await rows('select accounting_book_id,account_id,original_currency_id,sum(debit_amount)::text debit,sum(credit_amount)::text credit,sum(debit_fx)::text debit_fx,sum(credit_fx)::text credit_fx from gl_impact where transaction_id=$1 group by accounting_book_id,account_id,original_currency_id order by accounting_book_id,account_id,original_currency_id',[journal.transaction_id]):[];
   const proposals=journal?await value('select count(*)::int value from activos_fijos_propuestas where transaction_id=$1',[journal.transaction_id]):0;
   return{run,journal,assets,history,staged,lines,gl,proposals};
  }
  const schemaEvidence=await assertOpeningRuntimeSchema(db);
  const composition={metadataEvidence,protectedBefore,protectedAfter,headerBefore,headerAfter:await headerCatalogue(),glMetadata:glBefore.map(({body,...metadata})=>({...metadata,bodySha256:sha(body)})),schemaEvidence,caller:{signature:callerSignature,beforeSha256:sha(callerBefore),afterSha256:sha(callerAfter),patchSha256:sha(callerPatch),metadata:callerMetadata},runtimeBodies,cutCompletionScope:'Current Nov19 runner and original-month follow-up retained; no disposal/cut completion branch acceptance'};
  await owner();await db.exec('commit');
  return{db,runtime,owner,assume,rows,value,payload,assetPayload,ledgerRows,fxRows,validate,preview,post,reverse,depreciationPreview,depreciate,snapshot,stored,tables,composition,glCatalogue,glBefore,
   async close(){await runtime.close();}};
 }catch(error){await runtime.close();throw error;}
}

// Separate aggregate contract for legacy FX rows the current currency guard
// intentionally prevents creating. It is not the complete reconciliation
// helper, identity boundary, GL engine or historical operational acceptance.
export async function openingAssetLegacyFxCteContract(){
 const runtime=await isolatedFixedAssetOperatorRuntime();let db;
 try{
  const{PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  const definitionsFound=definitions(await read('./opening-balance-original-functions.sql')).filter(f=>f.name==='public.opening_fixed_asset_reconciliation');assert.equal(definitionsFound.length,1);
  const full=definitionsFound[0].sql,start=full.indexOf('existing as('),end=full.indexOf('),ledger_values as(',start);
  assert.ok(start>0&&end>start);assert.equal(full.split('existing as(').length,2);
  const cte=full.slice(start,end+1);assert.doesNotMatch(cte,/\b(?:insert|update|delete|alter|create|set_config)\b/i);
  await db.exec(`create table asset_category(category_id bigint primary key,asset_account_id bigint,depreciation_account_id bigint);
   create table asset(asset_id bigint primary key,subsidiary_id bigint,opening_run_id bigint,purchase_date date,opening_reversed_at timestamptz,purchase_cost numeric,exchange_rate numeric,category_id bigint);
   create table asset_depreciation(asset_id bigint,depreciation_date date,depreciation_amount numeric);
   create table asset_disposal(asset_id bigint,disposal_date date);
   insert into asset_category values(1,201,202);
   insert into asset values
    (1,1,null,'2026-09-01',null,137,2.5,1),(2,1,null,'2026-10-01',null,1000,1,1),
    (3,2,null,'2026-09-01',null,1000,1,1),(4,1,null,'2026-09-01',null,1000,1,1),
    (5,1,null,'2026-09-01','2026-09-20',1000,1,1),(6,1,1,'2026-09-01',null,1000,1,1),
    (7,1,null,'2026-09-01',null,50,2,1),(8,1,null,'2026-09-01',null,10,3,1);
   insert into asset_depreciation values(1,'2026-09-15',17),(2,'2026-09-15',999),(3,'2026-09-15',999),(4,'2026-09-15',999),(5,'2026-09-15',999),(6,'2026-09-15',999),(7,'2026-09-15',5),(8,'2026-10-01',999);
   insert into asset_disposal values(4,'2026-09-20'),(7,'2026-10-01');
  `);
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const snapshot=async()=>{const result={};for(const table of['asset','asset_category','asset_depreciation','asset_disposal'])result[table]=await rows('select *from '+table+' order by 1');return result;};
  const before=await snapshot();
  const query="with run as(select 1::bigint id,1::bigint subsidiary_id,date'2026-09-30'opening_date),"+cte+"select type,account_id,existing::text from existing order by account_id";
  const result=await rows(query);assert.deepEqual(result,[{type:'Costo histórico',account_id:201,existing:'472.5'},{type:'Depreciación acumulada',account_id:202,existing:'52.5'}]);assert.deepEqual(await snapshot(),before);
  assert.deepEqual(await rows(query),result);assert.deepEqual(await snapshot(),before);
  return{status:'PASS',fragmentSha256:sha(cte),result,scope:'Only exact existing CTE FX multiplication and date/company/disposal/reversal/current-run filters in four minimal synthetic tables; not full reconciliation or operational legacy FX acceptance'};
 }finally{try{if(db)await db.close();}finally{await runtime.close();}}
}

async function assertOpeningRuntimeSchema(db){
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const functions=await rows(`select n.nspname,p.proname,pg_get_functiondef(p.oid)definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='opening_balance_private'
   or(n.nspname='pending_cost_private'and p.proname like'opening_%')
   or(n.nspname='asset_posting_private'and p.proname='run_fixed_asset_depreciation')
   or(n.nspname='sequence_security_private'and p.proname like'runtime_%')
   or(n.nspname='public'and(p.proname like'opening_%'or p.proname like'create_journal_entry%'or p.proname in('sync_journal_transaction','sync_journal_gl_impacts','sync_journal_gl_impacts_trigger','run_fixed_asset_depreciation','run_fixed_asset_depreciation_before_disposal')))`);
 const required=new Map();
 const add=(table,fields)=>{const present=required.get(table)||new Set();for(const field of fields){assert.match(field,/^[a-z_]+$/);present.add(field);}required.set(table,present);};
 for(const fn of functions){
  for(const m of fn.definition.matchAll(/insert into\s+((?:[a-z_]+\.)?(?:"transaction"|[a-z_]+))\s*\(([^)]+)\)/gi))add(m[1].replaceAll('"','').replace(/^public\./,''),m[2].split(',').map(s=>s.trim()));
  if(fn.nspname==='public'&&fn.proname==='sync_journal_transaction')add('journal',[...fn.definition.matchAll(/\b(?:new|old)\.([a-z_]+)/gi)].map(m=>m[1]));
 }
 add('asset',['opening_run_id','is_opening_balance','opening_reversed_at']);
 add('asset_depreciation',['disposal_cut_monthly','opening_run_id','is_opening_balance','depreciated_months']);
 add('opening_fixed_asset_lines',['category_asset_account_id','category_depreciation_account_id','category_expense_account_id','category_useful_life_months','category_depreciation_method','category_residual_value_percentage']);
 const checked=[];
 for(const[table,fields]of required){
  const relation=table==='transaction'?'public."transaction"':table.includes('.')?table:'public.'+table;
  const actual=await rows('select attname from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped',[relation]);const present=new Set(actual.map(r=>r.attname));
  for(const field of fields)assert.ok(present.has(field),'Required actual runtime column '+relation+'.'+field);checked.push({table:relation,requiredColumns:[...fields].sort()});
 }
 const keys=await rows("select conrelid::regclass::text relation,pg_get_constraintdef(oid)definition from pg_constraint where conrelid in('public.journal'::regclass,'public.\"transaction\"'::regclass)and contype='u'order by conrelid");
 assert.equal(keys.length,2);assert.ok(keys.some(r=>r.definition==='UNIQUE (tran_number)'));assert.ok(keys.some(r=>r.definition==='UNIQUE (journal_number)'));
 const names=['asset_depreciation_regular_period_idx','asset_depreciation_opening_asset_idx','one_active_opening_per_subsidiary','opening_fixed_asset_number_idx'];
 const indexes=await rows('select c.relname name,i.indisunique,pg_get_indexdef(i.indexrelid)definition,pg_get_expr(i.indpred,i.indrelid)predicate from pg_index i join pg_class c on c.oid=i.indexrelid where c.relname=any($1::text[])order by c.relname',[names]);assert.equal(indexes.length,4);assert.ok(indexes.every(r=>r.indisunique&&r.predicate));
 const protectionNames=['validate_opening_asset_link_trigger','validate_opening_depreciation_link_trigger','a_protect_opening_journal_record','a_protect_opening_journal_lines','a_protect_opening_gl_impacts','a_protect_opening_transactions'];
 const protections=await rows('select t.tgname,c.relname relation,t.tgtype::int event_mask,t.tgenabled from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and t.tgname=any($1::text[])order by t.tgname',[protectionNames]);assert.equal(protections.length,6);assert.ok(protections.every(t=>t.tgenabled==='O'&&(t.event_mask&2)===2));
 return{functionsInspected:functions.length,columns:checked,keys,indexes,protections,scope:'Required runtime schema and relevant keys/triggers only; not a complete production constraint mirror'};
}

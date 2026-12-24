

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {isolatedPendingSubtotalLimit} from './setup-pending-subtotal-limit.mjs';
const read=async(name,expectedCanonicalSha256)=>{const url=new URL('../../supabase/migrations/'+name,import.meta.url),file=fileURLToPath(url),info=await lstat(file);assert.ok(info.isFile()&&!info.isSymbolicLink());assert.equal(await realpath(file),file);const bytes=await readFile(url),decoded=bytes.toString('utf8');assert.ok(Buffer.from(decoded,'utf8').equals(bytes),'Migration UTF-8 roundtrip');const canonical=decoded.replace(/\r\n/g,'\n');if(expectedCanonicalSha256)assert.equal(createHash('sha256').update(canonical,'utf8').digest('hex'),expectedCanonicalSha256,'Reviewed migration canonical text');return canonical;};
const runtimeSignatures=[
 'reverse_pending_invoice_journal_before_service_dimensions(bigint,jsonb)',
 'reverse_opening_pending_invoice_before_period_type(bigint,jsonb)',
 'pending_invoice_private.pending_invoice_reclassification_execute(date)',
 'next_transaction_number(bigint,bigint)',
 'sales_invoice_private.ensure_sales_invoice_number_sequence(bigint)'
];
const sourceTables=['journal','journal_line','gl_impact','transaction','pending_invoice_reversal','pending_invoice_reclassification_runs','pending_invoice_reclassification_items','opening_balance_runs','opening_balance_lines','opening_pending_invoice_items','opening_pending_invoice_lines','invoice','sales_invoice_line','sales_invoice_withholding','number_sequences','sequence_security_private.contexts'];


async function installCurrencySnapshotGuard(base){
 const db=base.db,name='20261224071301_guard_pending_reclassification_currency_snapshots.sql';
 const canonicalSha256='7cfc11e2ed2aa70596c5b2d02a71e29216dc0de78038c69ef53629168a9f9ea0';
 const sql=await read(name,canonicalSha256);
 const snapshot=async()=>(await db.query("select to_jsonb(p)-'prosrc' metadata,md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))body from pg_proc p where p.oid='pending_invoice_private.check_journal(bigint)'::regprocedure")).rows[0];
 await db.exec('reset role;begin');
 try{
  const before=await snapshot();assert.equal(before.body,'ce6eac1824fd34c7e2010c17e3ec1638','Actual base still has the reviewed prior validator');
  await db.exec(sql);const after=await snapshot();assert.equal(after.body,'393fd7b9b3182cca2f71948673bcf79b');assert.deepEqual(after.metadata,before.metadata);
  await db.exec(sql);const repeated=await snapshot();assert.deepEqual(repeated,after,'Applying the actual reviewed migration again preserves body and metadata');
  await db.exec('commit');return{name,canonicalSha256,before,after,repeated};
 }catch(error){await db.exec('rollback');throw error;}
}

async function installProtectedRuntimes(base){
 const db=base.db;await db.exec('reset role;begin');
 try{
  assert.equal((await db.query('select count(*)::int n from number_sequences')).rows[0].n,0);
  const hasJournalNumberKey=(await db.query("select exists(select 1 from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=any(c.conkey)where c.conrelid='public.journal'::regclass and c.contype in('u','p')and c.conkey=array[a.attnum]and a.attname='journal_number')value")).rows[0].value;
  if(!hasJournalNumberKey)await db.exec('alter table public.journal add unique(journal_number)');

  await db.exec([
   'alter table number_sequences add column entity_key text,alter column prefix type varchar(30),alter column suffix type varchar(30),alter column current_number set not null,alter column current_number set default 0,alter column padding_length type smallint,alter column padding_length set not null,alter column padding_length set default 6,alter column scope_type set not null,alter column allow_manual_update set not null,alter column allow_manual_update set default false,add check(current_number>=0),add check(padding_length between 1 and 20),add foreign key(transaction_type_id)references transaction_types on delete cascade,add foreign key(subsidiary_id)references subsidiaries on delete cascade',
   "create unique index isolated_pending_entity_sequence on number_sequences(entity_key)where scope_type='Entidad'",
   "insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(1,'core:number-sequences',true,true,true,true),(3,'core:number-sequences',true,false,false,false)",
   'insert into subsidiary_currencies(subsidiary_id,currency_id)values(1,2)on conflict do nothing'
  ].join(';'));
  await db.exec("insert into exchange_rates(from_currency_id,to_currency_id,effective_date,spot_rate)values(2,1,'2025-01-01',500)");
  const retirement=await read('20261102014321_activate_legacy_authorization_retirement_after_server.sql');
  const patches=[...retirement.matchAll(/do \$patch\$[\s\S]*?end\$patch\$;/g)].map(match=>match[0]);
  const pendingRetired=['pending_invoice_private.pending_invoice_control_options()','pending_invoice_private.pending_invoice_reclassification_preview(date)'];
  // Canonicalize only current definitions in memory; original MD5 guards below
  // still decide whether those actual definitions are the reviewed versions.
  for(const signature of[...runtimeSignatures,...pendingRetired]){
   const body=(await db.query('select pg_get_functiondef($1::regprocedure)d',[signature])).rows[0].d;await db.exec(body.replace(/\r\n/g,'\n'));
  }
  for(const signature of pendingRetired){const selected=patches.filter(patch=>patch.includes("oid='"+signature+"'::regprocedure"));assert.equal(selected.length,1);await db.exec(selected[0]);}

  const changedOids=(await db.query('select to_regprocedure(signature)::oid::int oid from unnest($1::text[])signature',[runtimeSignatures])).rows.map(row=>row.oid);
  const fingerprint=async()=>(await db.query("select p.oid::int oid,n.nspname,p.proname,md5(p.prosrc)body,p.prosecdef,p.proconfig,p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not like'pg_%'and n.nspname<>'information_schema'and p.oid<>all($1::oid[])order by p.oid",[changedOids])).rows;
  const protectedBefore=await fingerprint();
  const inheritedTriggers=(await db.query('select oid::int oid,tgfoid::int function_oid,tgname,tgtype,tgenabled,pg_get_triggerdef(oid)definition from pg_trigger where not tgisinternal order by oid')).rows;
  await db.exec(await read('20261101213845_secure_number_sequence_catalog.sql'));
  const sequencePatch=patches.filter(patch=>patch.includes("oid='sequence_security_private.allowed(text)'::regprocedure"));assert.equal(sequencePatch.length,1);await db.exec(sequencePatch[0]);
  const activation=await read('20261101214356_activate_number_sequence_boundary_after_server.sql');
  const guard=activation.match(/create function sequence_security_private\.guard\(\)[\s\S]*?end \$guard\$;/g);assert.equal(guard?.length,1);await db.exec(guard[0]);
  const wrap=activation.match(/do \$wrap\$[\s\S]*?end \$wrap\$;/g);assert.equal(wrap?.length,1);
  const list=wrap[0].match(/for r in select \*from\(values\n([\s\S]*?)\n \)v\(signature,inner_name,expected_hash\)loop/);assert.ok(list);
  const all=list[1].split('\n').filter(Boolean);assert.equal(all.length,7);
  const runtimeNames=['pending_reverse','opening_reverse','pending_reclass','transaction_next','sales_invoice_init'];
  const needed=all.filter(line=>runtimeNames.some(name=>line.includes(",'"+name+"',")));assert.equal(needed.length,5);
  await db.exec(wrap[0].replace(list[1],needed.map(line=>line.replace(/,$/,'')).join(',\n')));
  const trigger=activation.match(/create trigger sequence_boundary_guard[^;]+;/)?.[0];assert.ok(trigger);await db.exec(trigger);
  const acl=activation.match(/do \$acl\$[\s\S]*?end \$acl\$;/g);assert.equal(acl?.length,1);
  const nativeStart=acl[0].indexOf(' foreach s in array');assert.ok(nativeStart>0);
  const identityRevoke=acl[0].match(/execute format\('revoke all on sequence %s from public,anon,authenticated,service_role',pg_get_serial_sequence\('public\.number_sequences','sequence_id'\)\);/g);assert.equal(identityRevoke?.length,1);
  await db.exec(acl[0].slice(0,nativeStart)+identityRevoke[0]+'\nend $acl$;');
  await db.exec('revoke all on all functions in schema sequence_security_private from public,anon,authenticated,service_role;grant execute on function sequence_security_private.visible(public.number_sequences)to authenticated');
  const protectedAfter=new Map((await fingerprint()).map(fn=>[fn.oid,fn]));for(const fn of protectedBefore)assert.deepEqual(protectedAfter.get(fn.oid),fn);
  const triggersAfter=(await db.query("select oid::int oid,tgfoid::int function_oid,tgname,tgtype,tgenabled,pg_get_triggerdef(oid)definition from pg_trigger where not tgisinternal and tgname<>'sequence_boundary_guard'order by oid")).rows;assert.deepEqual(triggersAfter,inheritedTriggers);
  const runtimeBodies=(await db.query("select proname,md5(prosrc)body from pg_proc where pronamespace='sequence_security_private'::regnamespace and proname like'runtime_%'order by proname")).rows;
  const expected=needed.map(line=>line.match(/,'([a-f0-9]{32})'\),?$/)?.[1]);assert.ok(expected.every(Boolean));assert.deepEqual(runtimeBodies.map(row=>row.body).sort(),expected.sort());
  assert.equal(runtimeBodies.length,5);await db.exec('commit');return{protectedBefore,runtimeBodies,pendingRetired};
 }catch(error){await db.exec('rollback');throw error;}
}

export async function setupPendingInvoiceReclassificationIsolated(){
 const base=await isolatedPendingSubtotalLimit(),db=base.db;
 try{
  const currencySnapshotGuard=await installCurrencySnapshotGuard(base);
  const protection=await installProtectedRuntimes(base);
  const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
  const owner=()=>db.exec('reset role');
  const state=async(tables=sourceTables)=>{await owner();const snapshot={};for(const table of tables){assert.match(table,/^[a-z_]+(?:\.[a-z_]+)?$/);const qualified=table.includes('.')?table:'public."'+table+'"';snapshot[table]=(await db.query('select count(*)::int n,md5(coalesce(jsonb_agg(to_jsonb(r)order by to_jsonb(r)::text),\'[]\'::jsonb)::text)hash from '+qualified+' r')).rows[0];}return snapshot;};
  let serial=0;
  const source=async({reference='ASI_PEN-SYN-'+(++serial),amountOriginal='500',rate='520',currencyId=2,date='2025-12-01',fiscalPeriod=11,periodType='ACTUAL',details=true}={})=>{
   await base.assume();await owner();const row=(await db.query("insert into journal(journal_number,journal_date,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,journal_type,total_debit,total_credit,status,pending_initial_local,pending_initial_foreign,pending_balance_local,pending_balance_foreign,pending_reversed_local,pending_reversed_foreign,pending_period_type,reversal_status)values($1,$2,1,$3,$4,$5,'Asientos Pendientes de Facturar',$6,$6,'CONTABILIZADO',round($6::numeric*$5::numeric,6),$6,round($6::numeric*$5::numeric,6),$6,0,0,$7,'PENDIENTE')returning journal_id,transaction_id",[reference,date,currencyId,fiscalPeriod,rate,amountOriginal,periodType])).rows[0];
   if(details){const accounts=periodType==='ACTUAL'?[1601,403]:[1602,1604];
    await db.query("insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,department_id,cost_center_id,class_id,location_id,customer_id,entity_type,service_month,service_country_id,original_currency_id,historical_exchange_rate,note)values($1,$2,$4,0,$4,0,21,1900,30,1,900,'Cliente',$5,1,$6,$7,'Synthetic frozen pending control'),($1,$3,0,$4,0,$4,21,1900,30,1,900,'Cliente',$5,1,$6,$7,'Synthetic frozen pending counterpart')",[row.journal_id,...accounts,amountOriginal,date.slice(0,7),currencyId,rate]);
    await db.query('select public.sync_journal_gl_impacts($1)',[row.journal_id]);
   }
   return{sourceId:Number(row.journal_id),journalId:Number(row.journal_id),transactionId:Number(row.transaction_id),rate,currencyId,amountOriginal,date,periodType};
  };
  const invoice=async({subtotal='500',currencyId=1,rate=1,date='2026-01-15',fiscalPeriod=12,customerId=900,taxRate=13}={})=>{
   await base.assume();const payload={invoice_number:'AUTO',customer_id:customerId,payment_term_id:1,invoice_date:date,fiscal_period_id:fiscalPeriod,currency_id:currencyId,exchange_rate:rate,memo:'Synthetic actual billing invoice',lines:[{product_id:1,quantity:1,unit_price:subtotal,tax_code_id:1,tax_rate:taxRate,service_country_id:1,service_month:date.slice(0,7)}],supports:[]};
   const saved=await value('select public.save_sales_invoice($1::jsonb,null)value',[payload]);assert.ok(saved?.invoiceId);await owner();assert.equal(await value('select exchange_rate=$2::numeric value from invoice where invoice_id=$1',[saved.invoiceId,rate]),true,'Actual invoice keeps its catalog rate');await base.assume();return Number(saved.invoiceId);
  };

  const opening=async({amountOriginal='500',rate='520',currencyId=2,date='2025-12-31',originDate='2025-12-01',periodType='ACTUAL'}={})=>{
   await base.assume();const local=await value('select round($1::numeric*$2::numeric,6)::text value',[amountOriginal,rate]),currency=currencyId===1?'USD':'CRC';
   const accounts=periodType==='ACTUAL'?['113003','413001']:['113004','413002'];
   const rows=[{sourceType:'GL',sourceRow:1,account:accounts[0],currency,debit:local,credit:'0',debitFx:amountOriginal,creditFx:'0'},{sourceType:'GL',sourceRow:2,account:accounts[1],currency,debit:'0',credit:local,debitFx:'0',creditFx:amountOriginal,department:'ID:21',costCenter:'ID:1900'}];
   const lines=rows.map((row,index)=>({...row,isControlLine:index===0,sourceRow:index+2}));
   const payload={expectedSubsidiaryId:1,openingDate:date,loadType:'MID_YEAR',transitionAccountId:501,rows,assets:[],banks:[],pending:[{reference:'PEN-SYN-RECLASS-'+(++serial),periodType,originDate,entityTaxId:'SYN-CUSTOMER',currency,exchangeRate:rate,serviceMonth:originDate.slice(0,7),serviceCountry:'ID:1',lines}]};
   const validated=await value('select public.opening_balance_validate($1::jsonb)value',[payload]);assert.ok(validated?.run?.id);
   await db.query('select public.opening_balance_post($1)',[validated.run.id]);await owner();
   const item=(await db.query('select id,origin_journal_id from opening_pending_invoice_items where run_id=$1',[validated.run.id])).rows;assert.equal(item.length,1);
   return{sourceId:-Number(item[0].id),openingId:Number(item[0].id),runId:Number(validated.run.id),journalId:Number(item[0].origin_journal_id),amountOriginal,rate,currencyId,date,periodType};
  };
  const id=source=>typeof source==='object'?source.sourceId:source;
  const options=(source,date='2026-01-15')=>value('select public.pending_invoice_reversal_options($1,$2::date)value',[id(source),date]);
  const reverse=(source,amount,patch={})=>value('select public.reverse_pending_invoice_journal($1,$2::jsonb)value',[id(source),{reversalDate:'2026-01-15',amount,type:'ERROR_CORRECCION',errorDescription:'Synthetic isolated correction with historical rate',supports:[],...patch}]);
  const preview=(date='2026-01-01')=>value('select public.pending_invoice_reclassification_preview($1::date)value',[date]);
  const execute=(date='2026-01-01')=>value('select public.pending_invoice_reclassification_execute($1::date)value',[date]);
  const sourceInfo=async source=>{await owner();return(await db.query(id(source)>0?'select journal_id id,pending_initial_local::text initial_local,pending_initial_foreign::text initial_foreign,pending_balance_local::text balance_local,pending_balance_foreign::text balance_foreign,pending_reversed_local::text reversed_local,pending_reversed_foreign::text reversed_foreign,pending_period_type period_type,reversal_status from journal where journal_id=$1':'select id,initial_local::text initial_local,initial_foreign::text initial_foreign,balance_local::text balance_local,balance_foreign::text balance_foreign,reversed_local::text reversed_local,reversed_foreign::text reversed_foreign,period_type,reversal_status from opening_pending_invoice_items where id=-$1::bigint',[id(source)])).rows[0];};
  const posted=async jid=>{await owner();return(await db.query("select j.journal_id,j.journal_number,j.exchange_rate::text rate,j.total_debit::text debit,j.total_credit::text credit,j.pending_period_type,j.pending_origin_journal_id,j.reversed_from_journal_id,j.transaction_id,t.tran_number,t.total_amount::text total_amount,(select sum(debit_amount)::text from gl_impact where transaction_id=j.transaction_id)gl_debit,(select sum(credit_amount)::text from gl_impact where transaction_id=j.transaction_id)gl_credit,(select sum(debit_fx)::text from gl_impact where transaction_id=j.transaction_id)gl_foreign_debit,(select sum(credit_fx)::text from gl_impact where transaction_id=j.transaction_id)gl_foreign_credit from journal j join public.\"transaction\"t using(transaction_id)where j.journal_id=$1",[jid])).rows[0];};
  const detail=async jid=>{await owner();return(await db.query('select l.*,a.account_number from journal_line l join chart_accounts a using(account_id)where journal_id=$1 order by journal_line_id',[jid])).rows;};
  const contexts=async()=>{await owner();return value('select count(*)::int value from sequence_security_private.contexts');};
  return{...base,...protection,currencySnapshotGuard,db,value,owner,state,source,opening,invoice,options,reverse,preview,execute,sourceInfo,posted,detail,contexts,sourceTables};
 }catch(error){await base.close();throw error;}
}

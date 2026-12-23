import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setupSalesPdfUnificationIsolated} from './setup-sales-pdf-unification-isolated.mjs';

const read=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(s=>s.replace(/\r\n/g,'\n'));
export async function setupSalesInvoiceNumberIntegrityIsolated(){
 const base=await setupSalesPdfUnificationIsolated(),db=base.db;
 try{
  await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from number_sequences')).rows[0].n,0);
  // Complete the synthetic table fields used by the current sequence catalog,
  // retaining the actual writer and allocator instead of reinstalling Oct26.
  await db.exec(`alter table number_sequences add column entity_key text,
   alter column prefix type varchar(30),alter column suffix type varchar(30),
   alter column current_number set not null,alter column current_number set default 0,
   alter column padding_length type smallint,alter column padding_length set not null,alter column padding_length set default 6,
   alter column scope_type set not null,alter column allow_manual_update set not null,alter column allow_manual_update set default false,
   add check(current_number>=0),add check(padding_length between 1 and 20),
   add foreign key(transaction_type_id)references transaction_types on delete cascade,
   add foreign key(subsidiary_id)references subsidiaries on delete cascade;
   create unique index isolated_invoice_entity_sequence on number_sequences(entity_key)where scope_type='Entidad';
   insert into number_sequences(scope_type,transaction_type_id,subsidiary_id,prefix,suffix,current_number,padding_length,allow_manual_update)
    values('Transacción',41,1,'FAC-',null,0,8,true),('Transacción',41,2,'SYN-CUSTOM-','-Q',57,10,true);
   insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values
    (1,'core:number-sequences',true,true,true,true),(3,'core:number-sequences',true,false,false,false);
  `);
  const writerFingerprint=async()=>(await db.query(`select p.oid::int oid,p.proname,md5(p.prosrc)body,p.prosecdef,p.proconfig,p.proacl::text acl
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where(n.nspname='sales_invoice_private'and p.proname<>'ensure_sales_invoice_number_sequence')
   or p.oid='public.save_sales_invoice(jsonb,bigint)'::regprocedure order by p.oid`)).rows;
  const writerBefore=await writerFingerprint();
  await db.exec(await read('20261101213845_secure_number_sequence_catalog.sql'));
  const retirement=await read('20261102014321_activate_legacy_authorization_retirement_after_server.sql');
  const retirementPatches=[...retirement.matchAll(/do \$patch\$[\s\S]*?end\$patch\$;/g)].map(m=>m[0]).filter(s=>s.includes("oid='sequence_security_private.allowed(text)'::regprocedure"));assert.equal(retirementPatches.length,1);await db.exec(retirementPatches[0]);
  const activation=await read('20261101214356_activate_number_sequence_boundary_after_server.sql');
  const guard=activation.match(/create function sequence_security_private\.guard\(\)[\s\S]*?end \$guard\$;/g);assert.equal(guard?.length,1);await db.exec(guard[0]);
  for(const name of ['public.next_transaction_number(bigint,bigint)','sales_invoice_private.ensure_sales_invoice_number_sequence(bigint)']){
   const body=(await db.query('select pg_get_functiondef($1::regprocedure)d',[name])).rows[0].d;await db.exec(body.replace(/\r\n/g,'\n'));
  }
  const wrap=activation.match(/do \$wrap\$[\s\S]*?end \$wrap\$;/g);assert.equal(wrap?.length,1);
  const list=wrap[0].match(/for r in select \*from\(values\n([\s\S]*?)\n \)v\(signature,inner_name,expected_hash\)loop/);assert.ok(list);
  const all=list[1].split('\n').filter(Boolean);assert.equal(all.length,7);
  const needed=all.filter(line=>line.startsWith("('next_transaction_number(")||line.startsWith("('sales_invoice_private.ensure_sales_invoice_number_sequence("));assert.equal(needed.length,2);
  // Preserve the real wrapper generator and its original MD5 guards. The five
  // unrelated runtimes are not installed, simulated or claimed by this test.
  await db.exec(wrap[0].replace(list[1],needed.map(s=>s.replace(/,$/,'')).join(',\n')));
  const trigger=activation.match(/create trigger sequence_boundary_guard[^;]+;/)?.[0];assert.ok(trigger);await db.exec(trigger);
  const acl=activation.match(/do \$acl\$[\s\S]*?end \$acl\$;/g);assert.equal(acl?.length,1);
  const nativeStart=acl[0].indexOf(' foreach s in array');assert.ok(nativeStart>0);
  const identityRevoke=acl[0].match(/execute format\('revoke all on sequence %s from public,anon,authenticated,service_role',pg_get_serial_sequence\('public\.number_sequences','sequence_id'\)\);/g);assert.equal(identityRevoke?.length,1);
  await db.exec(acl[0].slice(0,nativeStart)+identityRevoke[0]+'\nend $acl$;');
  await db.exec('revoke all on all functions in schema sequence_security_private from public,anon,authenticated,service_role;grant execute on function sequence_security_private.visible(public.number_sequences)to authenticated;');
  assert.deepEqual(await writerFingerprint(),writerBefore);
  const runtimeBodies=(await db.query("select proname,md5(prosrc)body from pg_proc where pronamespace='sequence_security_private'::regnamespace and proname like'runtime_%'order by proname")).rows;
  assert.deepEqual(runtimeBodies.map(x=>x.body).sort(),['a11bbe0d1a12107a60f7d213ef2e08e9','8fde9fd392937b3bccc09d0e0b0cd458'].sort());
  // The Dec23 Dominican changes are supplemental capture/report APIs. Fail if
  // they begin touching this writer; these scenarios cover non-CR/non-DR only.
  for(const file of ['20261223141936_dominican_fiscal_capture.sql','20261223145758_dominican_fiscal_reports.sql','20261223151655_dominican_ecf_consumption.sql','20261223152528_dominican_settlement_precision.sql'])assert.doesNotMatch(await read(file),/\bsave_sales_invoice\b/i);
  const owner=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");};
  async function internal(user=1,role=1,company=1){await base.assume(user,role,company);await db.exec('reset role');}
  async function maintenance(run){
   await internal();await db.exec('savepoint isolated_sequence_seed');
   try{const id=await base.value("select sequence_security_private.enter('maintenance')value");const result=await run();await db.query('delete from sequence_security_private.contexts where id=$1',[id]);await db.exec('release savepoint isolated_sequence_seed');return result;}
   catch(error){await db.exec('rollback to savepoint isolated_sequence_seed;release savepoint isolated_sequence_seed');throw error;}
  }
  const sequences=async()=>{await owner();return(await db.query("select sequence_id,scope_type,entity_key,transaction_type_id,subsidiary_id,prefix,suffix,current_number::text current_number,padding_length,allow_manual_update from number_sequences order by sequence_id")).rows;};
  async function linked(id){await owner();return(await db.query('select i.invoice_number,t.tran_number,j.journal_number,i.transaction_id,i.journal_id,i.subsidiary_id from invoice i join "transaction"t on t.transaction_id=i.transaction_id join journal j on j.journal_id=i.journal_id where i.invoice_id=$1',[id])).rows[0];}
  const numberState=async()=>({sequences:await sequences(),contexts:await base.value('select count(*)::int value from sequence_security_private.contexts')});
  const documents=async()=>{await owner();const result={};for(const table of ['invoice','sales_invoice_line','sales_invoice_withholding','transaction','journal','journal_line','gl_impact'])result[table]=(await db.query('select count(*)::int n,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from public."'+table+'"t')).rows[0];return result;};
  await owner();return{...base,owner,internal,maintenance,sequences,linked,numberState,documents,writerBefore,runtimeBodies,
   ensure:company=>base.value('select sales_invoice_private.ensure_sales_invoice_number_sequence($1)value',[company]),
   allocate:company=>base.value('select public.next_transaction_number(41,$1)value',[company]),
   async sequence(company=1){return(await sequences()).find(x=>x.transaction_type_id===41&&x.subsidiary_id===company);}
  };
 }catch(error){await base.close();throw error;}
}


import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setupOpeningFixedAssetsDbIsolated} from './setup-opening-fixed-assets-db-isolated.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
async function source(name){
 const url=new URL('../../supabase/migrations/'+name,import.meta.url),file=fileURLToPath(url),info=await lstat(file);assert.ok(info.isFile()&&!info.isSymbolicLink());assert.equal(await realpath(file),file);
 const bytes=await readFile(url),text=bytes.toString('utf8');assert.ok(Buffer.from(text,'utf8').equals(bytes));return text.replace(/\r\n/g,'\n');
}
function definitions(text){return[...text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+((?:[a-z_]+\.)?[a-z_]+)\s*\([\s\S]*?\bas\s+(\$[a-z_]*\$)[\s\S]*?\2\s*;/gi)].map(m=>({name:m[1],sql:m[0],body:m[0].slice(m[0].indexOf(m[2])+m[2].length,m[0].lastIndexOf(m[2]))}));}
function oneDefinition(text,name){const found=definitions(text).filter(f=>f.name===name);assert.equal(found.length,1,'One actual function: '+name);return found[0];}
function exact(text,pattern,label){const found=text.match(pattern);assert.equal(found?.length,1,label);return found[0];}
const signatures=['asset_master_private.fixed_asset_report(jsonb)','asset_master_private.fixed_asset_analytics(jsonb)'];

export async function setupFixedAssetReportsIsolated(){
 const base=await setupOpeningFixedAssetsDbIsolated(),{db,value,rows,owner}=base;
 try{
  await owner();await db.exec('begin');
  const before=(await rows("select oid::int oid,to_jsonb(p)-'prosrc' metadata,prosrc from pg_proc p where oid=any($1::regprocedure[])order by oid",[signatures]));assert.equal(before.length,2);
  const fingerprint=()=>rows("select p.oid::int oid,to_jsonb(p)metadata from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not like'pg_%'and n.nspname<>'information_schema'order by p.oid");
  const inheritedBefore=await fingerprint();
  const triggerSnapshot=()=>rows('select oid::int oid,tgfoid::int function_oid,tgname,tgtype,tgenabled,pg_get_triggerdef(oid)definition from pg_trigger where not tgisinternal order by oid');
  const triggersBefore=await triggerSnapshot();
  const columns=()=>rows("select a.attrelid::int relation,a.attnum::int num,to_jsonb(a)metadata from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'and c.relkind='r'and a.attnum>0 order by a.attrelid,a.attnum");const columnsBefore=await columns();
  const opening=await source('20261012150000_opening_fixed_asset_auxiliary.sql'),exports=await source('20261020120000_fixed_asset_export_dimensions.sql'),operations=await source('20261031144205_secure_asset_operations.sql'),disposal=await source('20261119200000_asset_disposal_accounting.sql');
  const analyticsDefinition=oneDefinition(opening,'fixed_asset_analytics'),reportDefinition=oneDefinition(exports,'public.fixed_asset_report');
  for(const item of before){const expected=item.metadata.proname==='fixed_asset_analytics'?analyticsDefinition.body:reportDefinition.body;assert.equal(item.prosrc.replace(/\r\n/g,'\n'),expected,'Actual inherited report body matches its versioned pre-disposal source');}
  assert.equal(await value("select to_regprocedure('public.fixed_asset_account_reconciliation(bigint,date)')is null value"),true);
  const reconciliation=oneDefinition(opening,'fixed_asset_account_reconciliation');await db.exec(reconciliation.sql);
  assert.match(opening,/fixed_asset_account_reconciliation\(bigint,date\)from public,anon,authenticated;/);
  await db.exec('revoke all on function public.fixed_asset_account_reconciliation(bigint,date)from public,anon,authenticated');
  assert.equal(await value("select to_regnamespace('asset_operation_private')is null value"),true);
  await db.exec(exact(operations,/create schema asset_operation_private;/g,'Original private report-helper schema'));
  await db.exec(exact(operations,/revoke all on schema asset_operation_private from public,anon,authenticated,service_role;/g,'Original schema closure'));
  await db.exec(exact(operations,/grant usage on schema asset_operation_private to authenticated;/g,'Original authenticated schema usage'));
  assert.equal(await value("select count(*)::int value from pg_attribute where attrelid='public.asset_disposal'::regclass and attname='reversed_at'and not attisdropped"),0);
  const reversedColumn=exact(disposal,/add column reversed_at timestamptz/g,'Actual report reversal column');await db.exec('alter table public.asset_disposal '+reversedColumn);
  const exitLabel=oneDefinition(disposal,'asset_operation_private.exit_label');await db.exec(exitLabel.sql);
  assert.match(disposal,/asset_operation_private\.exit_label\(bigint\) from public,anon,authenticated,service_role;/);
  await db.exec('revoke all on function asset_operation_private.exit_label(bigint)from public,anon,authenticated,service_role');
  const enrichment=exact(disposal,/do \$\$declare body text;begin[\s\S]*?end\$\$;/g,'Single actual report-enrichment block');
  const stop=enrichment.indexOf(" body:=pg_get_functiondef('asset_operation_private.fixed_asset_operation_report(jsonb)'::regprocedure);");assert.ok(stop>0);const reportPatch=enrichment.slice(0,stop)+'end$$;';
  const substitutions=[
   ["'status',a.status","'status',a.status,'exitType',case when a.status='BAJA' then asset_operation_private.exit_label(a.asset_id) end"],
   ["'type','BAJA'","'type',case when d.reversed_at is not null then 'SALIDA REVERSADA' when d.disposal_type='VENTA' then 'VENTA' else 'BAJA' end"],
   ["'type',d.disposal_type","'type',d.disposal_type,'reversed',d.reversed_at is not null"]
  ];
  const expectedBodies=new Map();for(const item of before){let expected=item.prosrc;const relevant=item.metadata.proname==='fixed_asset_analytics'?substitutions:substitutions.slice(0,1);for(const[from,to]of relevant){assert.equal(expected.split(from).length,2,'One expected report replacement');expected=expected.replace(from,to);}expectedBodies.set(item.oid,expected);}
  await db.exec(reportPatch);
  const after=await rows("select oid::int oid,to_jsonb(p)-'prosrc' metadata,prosrc from pg_proc p where oid=any($1::regprocedure[])order by oid",[signatures]);assert.equal(after.length,2);
  for(const item of after){const old=before.find(row=>row.oid===item.oid);assert.ok(old);assert.deepEqual(item.metadata,old.metadata);assert.equal(item.prosrc,expectedBodies.get(item.oid));}
  const inheritedAfter=await fingerprint(),changed=new Set(before.map(row=>row.oid)),afterByOid=new Map(inheritedAfter.map(row=>[row.oid,row]));
  for(const old of inheritedBefore)if(!changed.has(old.oid))assert.deepEqual(afterByOid.get(old.oid),old,'No inherited non-report function changed');
  const beforeOids=new Set(inheritedBefore.map(row=>row.oid));const added=inheritedAfter.filter(row=>!beforeOids.has(row.oid));assert.equal(added.length,2);assert.deepEqual(added.map(row=>row.metadata.proname).sort(),['exit_label','fixed_asset_account_reconciliation']);
  assert.deepEqual(await triggerSnapshot(),triggersBefore);
  const columnsAfter=await columns(),columnKey=row=>row.relation+':'+row.num,oldColumns=new Map(columnsBefore.map(row=>[columnKey(row),row])),newColumns=columnsAfter.filter(row=>!oldColumns.has(columnKey(row)));for(const old of columnsBefore)assert.deepEqual(columnsAfter.find(row=>columnKey(row)===columnKey(old)),old);assert.equal(newColumns.length,1);assert.equal(newColumns[0].metadata.attname,'reversed_at');assert.equal(Number(newColumns[0].metadata.atttypid),1184);assert.equal(newColumns[0].relation,await value("select 'public.asset_disposal'::regclass::oid::int value"));
  for(const role of['anon','authenticated','service_role'])for(const signature of['public.fixed_asset_account_reconciliation(bigint,date)','asset_operation_private.exit_label(bigint)'])assert.equal(await value("select has_function_privilege($1,$2,'execute')value",[role,signature]),false);
  const reportComposition={reportBodies:after.map(row=>({oid:row.oid,signature:row.metadata.proname,beforeSha256:sha(before.find(old=>old.oid===row.oid).prosrc),afterSha256:sha(row.prosrc),metadata:row.metadata})),preservedFunctionCount:inheritedBefore.length-2,addedFunctions:added.map(row=>row.metadata.proname),triggerCount:triggersBefore.length,newColumns,sourceSha256:{opening:sha(opening),exports:sha(exports),operations:sha(operations),disposal:sha(disposal),reportPatch:sha(reportPatch),reconciliation:sha(reconciliation.sql),exitLabel:sha(exitLabel.sql)},scope:'Current report projection composition only; no asset-operation writers or historical DDL/data replay'};
  await db.exec('commit');
  const report=filters=>value('select public.fixed_asset_analytics($1::jsonb)value',[{from:'2000-01-01',to:'2099-12-31',...filters}]);
  const readTables=['asset_disposal','asset_revaluation','asset_impairment','accounting_books'];
  const reportSnapshot=async()=>{const state=await base.snapshot();for(const table of readTables)state[table]=(await rows('select count(*)::int count,md5(coalesce(jsonb_agg(to_jsonb(t)order by to_jsonb(t)::text),\'[]\'::jsonb)::text)hash from public.'+table+' t'))[0];return state;};
  const opened=async(payload=base.payload())=>{await base.assume();const draft=await base.validate(payload);await base.post(draft.run.id);const state=await base.stored(draft.run.id);assert.equal(state.assets.length,payload.assets.length);return state;};
  return{...base,report,reportSnapshot,reportComposition,opened,readTables};
 }catch(error){try{await db.exec('rollback;reset role');}finally{await base.close();}throw error;}
}

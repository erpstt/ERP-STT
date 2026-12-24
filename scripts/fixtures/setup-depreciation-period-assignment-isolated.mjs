import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setupOpeningFixedAssetsDbIsolated} from './setup-opening-fixed-assets-db-isolated.mjs';
const quote=name=>'"'+name.replaceAll('"','""')+'"';
export async function setupDepreciationPeriodAssignmentIsolated(){
 const frozen=await readFile(new URL('./setup-opening-fixed-assets-db-isolated.mjs',import.meta.url));
 assert.equal(createHash('sha256').update(frozen.toString('utf8').replaceAll('\r\n','\n')).digest('hex'),'2c47a15746f5805d8bc0dd8243ce1698496c7312f4fafe3d6c591cca2218658a','Opening composition remains frozen');
 const base=await setupOpeningFixedAssetsDbIsolated(),{db,rows,value,owner}=base;
 try{
  await owner();await db.exec('begin');
  const catalog=async()=>(await rows("select (select md5(coalesce(jsonb_agg(to_jsonb(p)order by p.oid),'[]'::jsonb)::text)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not like 'pg_%' and n.nspname<>'information_schema')functions,(select md5(coalesce(jsonb_agg(to_jsonb(t)order by t.oid),'[]'::jsonb)::text)from pg_trigger t where not t.tgisinternal)triggers,(select md5(coalesce(jsonb_agg(jsonb_build_array(c.oid,c.relacl)order by c.oid),'[]'::jsonb)::text)from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not like 'pg_%' and n.nspname<>'information_schema')relation_acl")).at(0);
  const catalogBefore=await catalog(),financialBefore=await base.snapshot();
  const originalPeriod=(await rows("select fiscal_period_id::int fiscal_period_id,subsidiary_id::int subsidiary_id,start_date::text,end_date::text from fiscal_periods where fiscal_period_id=10")).at(0);
  assert.deepEqual(originalPeriod,{fiscal_period_id:10,subsidiary_id:1,start_date:'2026-09-01',end_date:'2026-10-31'});
  // This stricter zero-reference requirement also excludes any indirectly
  // dependent posting/date: no financial root may point to period10 at all.
  const references=await rows(`select distinct n.nspname,c.relname,a.attname,
   array(select date_attribute.attname from pg_attribute date_attribute where date_attribute.attrelid=c.oid and date_attribute.attnum>0 and not date_attribute.attisdropped and date_attribute.atttypid='date'::regtype order by date_attribute.attnum)date_columns
   from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
   where c.relkind in('r','p')and n.nspname not like 'pg_%' and n.nspname<>'information_schema'
    and a.attnum>0 and not a.attisdropped and a.atttypid in('int8'::regtype,'int4'::regtype,'int2'::regtype)
    and(c.oid<>'public.fiscal_periods'::regclass)and(
     a.attname in('fiscal_period_id','period_id','posting_period_id','depreciation_period_id')
     or exists(select 1 from pg_constraint fk cross join lateral unnest(fk.conkey,fk.confkey)key_pair(local_attribute,foreign_attribute)
      join pg_attribute target on target.attrelid=fk.confrelid and target.attnum=key_pair.foreign_attribute
      where fk.contype='f'and fk.conrelid=c.oid and fk.confrelid='public.fiscal_periods'::regclass
       and key_pair.local_attribute=a.attnum and target.attname='fiscal_period_id'))
   order by n.nspname,c.relname,a.attname`);
  const referenceEvidence=[];
  for(const reference of references){
   const table=quote(reference.nspname)+'.'+quote(reference.relname),column=quote(reference.attname);
   const count=await value('select count(*)::int value from '+table+' where '+column+'=10');
   const dates={};for(const field of reference.date_columns)dates[field]=(await rows('select min('+quote(field)+')::text earliest,max('+quote(field)+')::text latest from '+table+' where '+column+'=10')).at(0);
   referenceEvidence.push({...reference,count,dates});assert.equal(count,0,'Calendar adjustment stops on every existing period10 financial reference: '+JSON.stringify(referenceEvidence.at(-1)));
  }
  assert.ok(references.some(row=>row.relname==='journal')&&references.some(row=>row.relname==='transaction')&&references.some(row=>row.relname==='gl_impact')&&references.some(row=>row.relname==='asset_depreciation'),'All core posting roots are inspected');
  assert.equal(await value('select count(*)::int value from fiscal_periods where fiscal_period_id in(9101,9102)'),0);
  await db.exec("update fiscal_periods set start_date='2026-10-01'where fiscal_period_id=10;insert into fiscal_periods(fiscal_period_id,subsidiary_id,start_date,end_date,period_name,is_closed,gl_closed,ar_closed,ap_closed,is_inactive)values(9101,1,'2026-08-01','2026-08-31','Synthetic August2026',false,false,false,false,false),(9102,1,'2026-09-01','2026-09-30','Synthetic September2026',false,false,false,false,false)");
  const overlaps=await rows("select a.subsidiary_id,a.fiscal_period_id first_id,b.fiscal_period_id second_id from fiscal_periods a join fiscal_periods b on b.subsidiary_id=a.subsidiary_id and b.fiscal_period_id>a.fiscal_period_id where daterange(a.start_date,a.end_date,'[]')&&daterange(b.start_date,b.end_date,'[]')");assert.deepEqual(overlaps,[],'The entire synthetic calendar has no subsidiary overlap');
  const expectedPeriods=await rows("select fiscal_period_id::int id,subsidiary_id::int subsidiary_id,period_name,start_date::text,end_date::text from fiscal_periods where fiscal_period_id in(9101,9102)order by fiscal_period_id");
  assert.equal(expectedPeriods.length,2);assert.equal(await value("select end_date+1=(select start_date from fiscal_periods where fiscal_period_id=9102)value from fiscal_periods where fiscal_period_id=9101"),true);
  const financialAfter=await base.snapshot();for(const table of base.tables)if(table!=='fiscal_periods')assert.deepEqual(financialAfter[table],financialBefore[table],'Calendar setup cannot modify '+table);
  const catalogAfter=await catalog();assert.deepEqual(catalogAfter,catalogBefore);
  const calendarEvidence={originalDates:['2026-08-31','2026-09-01'],originalPeriod,referenceEvidence,expectedPeriods,overlaps,catalogBefore,catalogAfter,scope:'Only synthetic calendar rows adjusted; zero financial references to period10; no financial dates, documents or engines changed'};
  await db.exec('commit');return{...base,calendarEvidence,catalog,previewPeriod:date=>base.depreciationPreview(date)};
 }catch(error){try{await db.exec('rollback');}finally{await base.close();}throw error;}
}

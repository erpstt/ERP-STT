import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isolatedBudgetControlRuntime} from './isolated-budget-control-runtime.mjs';

export const withholdingBases=['Subtotal antes de impuestos','Importe de impuestos','Total de la factura con impuestos'];
export const withholdingMoments=['Al registrar la factura','Al aplicar el pago'];
const source=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8').then(text=>text.replaceAll('\r\n','\n'));
function tableDefinition(sql,name){
 const rows=sql.split('\n').filter(line=>line.startsWith('create table if not exists public.'+name+'('));
 assert.equal(rows.length,1,'Expected one exact tax CREATE TABLE: '+name);
 assert.ok(rows[0].endsWith(';'),'Tax CREATE TABLE must retain its complete source statement');
 return rows[0];
}
function firstStatement(sql){const end=sql.indexOf(';');assert.ok(end>0);return sql.slice(0,end+1);}

// Owner-only metadata: preserve real tax DDL and withholding migrations.
// Countries and companies supply synthetic FK keys. No tax API, RLS/role
// acceptance, invoice accounting or production catalog is tested.
export async function setupTaxWithholdingBaseIsolated(){
 const boundary=await isolatedBudgetControlRuntime();let db;
 try{
  const {PGlite}=await import('@electric-sql/pglite');db=new PGlite();
  await db.exec(`create table countries(country_id bigint primary key,name text);
   create table subsidiaries(subsidiary_id bigint primary key,country_id bigint references countries);
   insert into countries values(1,'Synthetic fiscal country');insert into subsidiaries values(1,1);`);
  const catalog=await source('20260806140000_create_configuration_catalogs.sql');
  for(const name of ['tax_agencies','tax_types','tax_codes'])await db.exec(tableDefinition(catalog,name));
  const agency=(await db.query("insert into tax_agencies(agency_name,country_id,subsidiary_id,tax_id)values('Synthetic fiscal agency',1,1,'SYNTHETIC')returning tax_agency_id")).rows[0].tax_agency_id;
  const type=(await db.query("insert into tax_types(country_id,type_name)values(1,'Synthetic fiscal type')returning tax_type_id")).rows[0].tax_type_id;
  const baseMigration=await source('20260911120000_tax_withholding_calculation_base.sql');
  const momentMigration=await source('20260911121000_tax_withholding_application_moment.sql');
  // Real first ADD COLUMN statements model an existing-column historical state.
  // Full migrations below exercise both backfill and ordinary-code cleanup.
  await db.exec(firstStatement(baseMigration));await db.exec(firstStatement(momentMigration));
  let serial=0;
  async function insert({name='Synthetic tax '+(++serial),withholding,base=null,moment=null,rate=5}={}){
   const args=[name,rate,agency,type,base,moment];
   const columns='code_name,rate_percentage,country_id,tax_agency_id,tax_type_id,subsidiary_id,withholding_calculation_base,withholding_application_moment';
   return (await db.query(withholding===undefined
    ?'insert into tax_codes('+columns+')values($1,$2,1,$3,$4,1,$5,$6)returning *'
    :'insert into tax_codes('+columns+',is_withholding)values($1,$2,1,$3,$4,1,$5,$6,$7)returning *',
    withholding===undefined?args:[...args,withholding])).rows[0];
  }
  const missing=await insert({name:'Synthetic historical missing',withholding:true});
  const preserved=await insert({name:'Synthetic historical configured',withholding:true,base:withholdingBases[2],moment:withholdingMoments[1]});
  const cleared=await insert({name:'Synthetic ordinary default',base:withholdingBases[1],moment:withholdingMoments[1]});
  const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
  const snapshot=()=>value("select jsonb_agg(to_jsonb(t)order by tax_code_id)value from public.tax_codes t");
  const historicalRows=await snapshot();
  await db.exec('begin');
  try{await db.exec(baseMigration);await db.exec(momentMigration);await db.exec('commit');}
  catch(error){await db.exec('rollback');throw error;}
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const expected=['withholding_application_moment','withholding_calculation_base'];
  async function columns(){return rows("select column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public'and table_name='tax_codes'and column_name=any($1)order by column_name",[expected]);}
  async function inspect(){
   const metadata=await columns();
   if(metadata.length!==2||metadata.some((row,index)=>row.column_name!==expected[index]))throw Object.assign(Error('Withholding schema is incomplete.'),{code:'WITHHOLDING_SCHEMA_INCOMPLETE'});
   return (await db.query(`select
    count(*)filter(where is_withholding)::int withholding,
    count(*)filter(where is_withholding and withholding_calculation_base=any($1)and withholding_application_moment=any($2))::int configured,
    count(*)filter(where(is_withholding and((withholding_calculation_base=any($1))is not true or(withholding_application_moment=any($2))is not true))
     or(not is_withholding and(withholding_calculation_base is not null or withholding_application_moment is not null)))::int invalid
    from public.tax_codes`,[withholdingBases,withholdingMoments])).rows[0];
  }
  async function legacyInvalid(){return value(`select count(*)::int value from public.tax_codes
   where(is_withholding and(withholding_calculation_base not in('Subtotal antes de impuestos','Importe de impuestos','Total de la factura con impuestos')
    or withholding_application_moment not in('Al registrar la factura','Al aplicar el pago')))
   or(not is_withholding and(withholding_calculation_base is not null or withholding_application_moment is not null))`);}
  async function consistent(){const result=await inspect();if(result.invalid!==0||result.configured!==result.withholding)throw Object.assign(Error('Synthetic withholding configuration is incomplete.'),{code:'WITHHOLDING_CONFIGURATION_INCOMPLETE'});return result;}
  return{db,boundary,rows,value,insert,columns,inspect,legacyInvalid,consistent,snapshot,historicalRows,
   seed:{missing:missing.tax_code_id,preserved:preserved.tax_code_id,cleared:cleared.tax_code_id},
   async close(){try{await db.close();}finally{await boundary.close();}}};
 }catch(error){try{if(db)await db.close();}finally{await boundary.close();}throw error;}
}



import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setupAssetCategoriesIsolated} from './setup-asset-categories-isolated.mjs';
export async function setupFixedAssetsWorkflowIsolated(){
 const bytes=await readFile(new URL('./setup-asset-categories-isolated.mjs',import.meta.url)),text=bytes.toString('utf8');assert.ok(Buffer.from(text,'utf8').equals(bytes));const categoryFixtureCanonicalSha256=createHash('sha256').update(text.replaceAll('\r\n','\n')).digest('hex');assert.equal(categoryFixtureCanonicalSha256,'17b0ccc7c8549ed3c0a753c32ea4bcce9a20c360a92aef2f42e7eb6dfb8db458');
 const base=await setupAssetCategoriesIsolated(),{db,rows,value,owner}=base;
 try{
  let serial=0;
  const options=()=>value('select public.fixed_asset_options()value');
  const save=(payload,id=null)=>value('select public.save_fixed_asset($1::jsonb,$2::bigint)value',[payload,id]);
  const report=filters=>value('select public.fixed_asset_report($1::jsonb)value',[filters??{}]);
  const detail=id=>value('select public.fixed_asset_detail($1::bigint)value',[id]);
  const remove=id=>value('select public.delete_fixed_asset($1::bigint)value',[id]);
  const catalogSave=(payload,id)=>value('select public.save_fixed_asset_catalog($1::jsonb,$2::bigint)value',[payload,id]);
  const assetRow=async id=>{await owner();return(await rows('select *from asset where asset_id=$1',[id]))[0];};
  const assetPayload=(categoryId,patch={})=>({name:'Synthetic workflow asset '+(++serial),description:'Synthetic ordinary master workflow',serial:'SYNTHETIC-WORKFLOW-'+serial,category_id:categoryId,location_id:1,currency_id:1,purchase_date:'2026-10-01',service_date:'2026-10-01',cost:'1200',rate:1,status:'ACTIVO',...patch});
  const own=async({categoryPatch={},assetPatch={}}={})=>{
   await base.assume();const categoryPayload=await base.manualPayload({code:'SYN-WORK-CAT-'+(++serial),name:'Synthetic workflow category '+serial,useful_life_months:12,residual:0,...categoryPatch});const categorySaved=await base.save(categoryPayload);assert.ok(categorySaved?.id);const category=await base.stored(categorySaved.id);await base.assume();const payload=assetPayload(categorySaved.id,assetPatch),saved=await save(payload);assert.ok(saved?.id);const asset=await assetRow(saved.id);assert.ok(asset);assert.equal(Number(asset.category_id),Number(categorySaved.id));assert.equal(asset.is_opening_balance,false);assert.equal(asset.opening_run_id,null);return{id:Number(saved.id),categoryId:Number(categorySaved.id),category,categoryPayload,payload,saved,asset};
  };

  const history=async id=>{await owner();return rows('select d.*,d.depreciation_date::text posted_date,j.journal_id,j.transaction_id,j.journal_number from asset_depreciation d left join gl_impact impact on impact.gl_impact_id=d.gl_impact_id left join journal j on j.transaction_id=impact.transaction_id where d.asset_id=$1 order by d.depreciation_id',[id]);};
  const ledger=async journalId=>{
   await owner();const header=(await rows('select journal_id,journal_number,journal_type,status,journal_date::text,memo,transaction_id,currency_id,exchange_rate::text,fiscal_period_id,total_debit::text,total_credit::text from journal where journal_id=$1',[journalId]))[0];assert.ok(header);
   const transaction=(await rows('select transaction_id,tran_number,tran_date::text,transaction_type_id,currency_id,exchange_rate::text,fiscal_period_id,total_amount::text from public."transaction"where transaction_id=$1',[header.transaction_id]))[0];assert.ok(transaction);
   const lines=await rows('select *from journal_line where journal_id=$1 order by journal_line_id',[journalId]);
   const impacts=await rows('select gl_impact_id,transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount::text,credit_amount::text,debit_fx::text,credit_fx::text,posting_date::text,original_currency_id from gl_impact where transaction_id=$1 order by gl_impact_id',[header.transaction_id]);return{header,transaction,lines,impacts};
  };
  const post=(id,date='2026-10-31')=>base.depreciate(date,[id]);
  const run=(date,ids)=>base.depreciate(date,ids);
  const catalogBefore=await base.catalog();await base.preserved();assert.deepEqual(await base.catalog(),catalogBefore);
  return{...base,options,save,report,detail,remove,catalogSave,assetRow,assetPayload,own,history,ledger,post,run,preview:base.depreciationPreview,categorySave:base.save,categoryRow:base.stored,workflowSnapshot:base.categorySnapshot,workflowComposition:{categoryFixtureCanonicalSha256,catalogBefore,scope:'Ordinary protected asset master and monthly depreciation; no capitalization, disposal completion, revaluation or report-enrichment acceptance'}};
 }catch(error){await base.close();throw error;}
}

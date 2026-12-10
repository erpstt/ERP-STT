import {bankContext} from './bank-ui.js?v=20261105-banking-functional';
export const emptyJournalVoid=()=>({row:null,reason:'',date:'',acknowledged:false,busy:false,error:'',context:''});
export const journalVoidMethods={
 canVoidJournal(row){
  return this.activeCatalog?.slug==='journals'&&this.canCurrentAction('edit')&&row.status==='CONTABILIZADO'&&!row.reversed_from_journal_id&&!row.is_opening_balance&&!row.is_year_end_closing&&!row.fx_revaluation_run_id&&!row.asset_proposal_internal&&['asiento de diario general','asiento de nominas','asiento de liquidacion','asiento utilidades'].includes(this.normalizeCatalogSearch(row.journal_type));
 },
 async openJournalVoid(row){
  if(!this.canVoidJournal(row)||this.journalVoidDialog.busy)return;
  this.journalVoidDialog={...emptyJournalVoid(),row:{...row},date:String(row.journal_date??'').slice(0,10),context:bankContext()};
  await this.$nextTick();document.getElementById('journalVoidDialog')?.showModal();document.getElementById('journalVoidReason')?.focus();
 },
 closeJournalVoid(){if(this.journalVoidDialog.busy)return;document.getElementById('journalVoidDialog')?.close();this.journalVoidDialog=emptyJournalVoid();},
 async confirmJournalVoid(){
  const state=this.journalVoidDialog;if(state.busy||!state.row)return;
  if(state.context!==bankContext()||!this.canVoidJournal(state.row)){state.error='El contexto cambió. Cierre la ventana y consulte el diario nuevamente.';return;}
  const reason=state.reason.trim();if(!state.acknowledged||reason.length<10||reason.length>1000||!/^\d{4}-\d{2}-\d{2}$/.test(state.date)){state.error='Indique la fecha, el motivo (mínimo 10 caracteres) y confirme la anulación.';return;}
  state.busy=true;state.error='';
  try{const result=await this.api(`/api/accounting/journal-entry/${state.row.journal_id}/void`,{method:'POST',body:JSON.stringify({reason,date:state.date,acknowledged:true})});
   document.getElementById('journalVoidDialog')?.close();this.journalVoidDialog=emptyJournalVoid();
   if(state.context===bankContext()){await this.loadCatalog();this.tableNotice=`Diario anulado. Se generó el asiento de reversión #${result.journalId}. El original y su historial se conservan.`;}
  }catch(error){state.error=error instanceof Error?error.message:'No fue posible confirmar la anulación. Actualice el catálogo antes de reintentar.';}finally{state.busy=false;}
 }
};

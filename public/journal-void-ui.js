import {bankContext} from './bank-ui.js?v=20261105-banking-functional';
export const emptyJournalVoid=()=>({row:null,reason:'',date:'',acknowledged:false,busy:false,error:'',context:'',previewLoading:false,previewError:'',previewLines:[],previewTotals:null,previewCurrency:''});
export const journalVoidMethods={
 canVoidJournal(row){
  return this.activeCatalog?.slug==='journals'&&this.canCurrentAction('edit')&&row.can_void_journal===true&&row.status==='CONTABILIZADO'&&!row.reversed_from_journal_id&&!row.is_opening_balance&&!row.is_year_end_closing&&!row.fx_revaluation_run_id&&!row.asset_proposal_internal&&['asiento de diario general','asiento de nominas','asiento de liquidacion','asiento utilidades'].includes(this.normalizeCatalogSearch(row.journal_type));
 },
 async openJournalVoid(row){
  if(!this.canVoidJournal(row)||this.journalVoidDialog.busy)return;
  this.journalVoidDialog={...emptyJournalVoid(),row:{...row},date:String(row.journal_date??'').slice(0,10),context:bankContext()};
  await this.$nextTick();document.getElementById('journalVoidDialog')?.showModal();document.getElementById('journalVoidReason')?.focus();
  await this.loadJournalVoidPreview();
 },
 async loadJournalVoidPreview(){
  const state=this.journalVoidDialog;if(!state.row||state.busy)return;
  state.previewLoading=true;state.previewError='';state.previewLines=[];state.previewTotals=null;state.acknowledged=false;
  try{const detail=await this.api(`/api/accounting/journal-view/${state.row.journal_id}`);
   if(this.journalVoidDialog!==state)return;
   if(state.context!==bankContext())throw Error('El contexto cambió. Cierre la ventana y consulte el diario nuevamente.');
   const journal=detail.journals?.find(row=>String(row.journal_id)===String(state.row.journal_id));
   if(!journal||!this.canVoidJournal({...state.row,...journal}))throw Error('El diario ya no está disponible para anular. Actualice el catálogo.');
   const find=(rows,key,id)=>(rows??[]).find(row=>String(row[key])===String(id));
   const lines=(detail.lines??[]).filter(row=>String(row.journal_id)===String(journal.journal_id)).sort((a,b)=>Number(a.journal_line_id)-Number(b.journal_line_id));
   if(!lines.length)throw Error('El diario no tiene líneas disponibles para previsualizar.');
   const amount=value=>{const n=Number(value??0);if(!Number.isFinite(n)||n<0)throw Error('No fue posible validar los importes del diario.');return n;};
   state.previewLines=lines.map(line=>{const account=find(detail.accounts,'account_id',line.account_id),department=find(detail.departments,'department_id',line.department_id),cost=find(detail.costs,'cost_center_id',line.cost_center_id);return{id:line.journal_line_id,account:account?.account_number??`#${line.account_id}`,name:account?.account_name??'Cuenta sin descripción',department:department?.name??(line.department_id?`#${line.department_id}`:''),cost:[cost?.code,cost?.name].filter(Boolean).join(' · ')||(line.cost_center_id?`#${line.cost_center_id}`:''),note:line.note??'',debit:amount(line.debit),credit:amount(line.credit),debitFx:amount(line.debit_fx),creditFx:amount(line.credit_fx)};});
   const totals=state.previewLines.reduce((sum,line)=>({debit:sum.debit+line.debit,credit:sum.credit+line.credit,debitFx:sum.debitFx+line.debitFx,creditFx:sum.creditFx+line.creditFx}),{debit:0,credit:0,debitFx:0,creditFx:0});
   if(Math.abs(totals.debit-totals.credit)>0.005)throw Error('El diario presenta una diferencia entre débitos y créditos. Revíselo antes de anular.');
   state.previewTotals=totals;state.row={...state.row,...journal,total_debit:totals.debit,total_credit:totals.credit};
   const currency=find(detail.currencies,'currency_id',journal.currency_id);state.previewCurrency=currency?.currency_code??currency?.name??'';
  }catch(error){if(this.journalVoidDialog===state){state.previewLines=[];state.previewTotals=null;state.previewError=error instanceof Error?error.message:'No fue posible cargar las líneas del diario.';}}finally{if(this.journalVoidDialog===state)state.previewLoading=false;}
 },
 journalVoidAmount(value){return Number(value??0).toLocaleString('es-CR',{minimumFractionDigits:2,maximumFractionDigits:2});},
 closeJournalVoid(){if(this.journalVoidDialog.busy)return;document.getElementById('journalVoidDialog')?.close();this.journalVoidDialog=emptyJournalVoid();},
 async confirmJournalVoid(){
  const state=this.journalVoidDialog;if(state.busy||!state.row)return;
  if(state.previewLoading||state.previewError||!state.previewTotals){state.error='Espere a que se cargue la previsualización antes de confirmar.';return;}
  if(state.context!==bankContext()||!this.canVoidJournal(state.row)){state.error='El contexto cambió. Cierre la ventana y consulte el diario nuevamente.';return;}
  const reason=state.reason.trim();if(!state.acknowledged||reason.length<10||reason.length>1000||!/^\d{4}-\d{2}-\d{2}$/.test(state.date)){state.error='Indique la fecha, el motivo (mínimo 10 caracteres) y confirme la anulación.';return;}
  state.busy=true;state.error='';
  try{const result=await this.api(`/api/accounting/journal-entry/${state.row.journal_id}/void`,{method:'POST',body:JSON.stringify({reason,date:state.date,acknowledged:true})});
   document.getElementById('journalVoidDialog')?.close();this.journalVoidDialog=emptyJournalVoid();
   if(state.context===bankContext()){await this.loadCatalog();this.tableNotice=`Diario anulado. Se generó el asiento de reversión #${result.journalId}. El original y su historial se conservan.`;}
  }catch(error){state.error=error instanceof Error?error.message:'No fue posible confirmar la anulación. Actualice el catálogo antes de reintentar.';}finally{state.busy=false;}
 }
};

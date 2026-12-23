// Inspection data only. Catalog expectations do not establish authorization or
// successful execution of the financial consolidation engine.
export const financialConsolidationCatalogInspections=Object.freeze([
 Object.freeze({id:'tables',expectedCount:3,query:"select count(*)::int n from information_schema.tables where table_schema='public'and table_name in('consolidation_runs','consolidation_eliminations','consolidation_worksheet')"}),
 Object.freeze({id:'functions',expectedCount:6,query:"select count(distinct proname)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and proname in('consolidation_options','consolidation_init','consolidation_translate','consolidation_process','consolidation_worksheet_data','consolidation_publish')"}),
 Object.freeze({id:'permissions',expectedCount:2,query:"select count(*)::int n from permissions where code in('ACC_CONSOLIDATION_RUN','ACC_CONSOLIDATION_PUBLISH')"})
]);
export const financialConsolidationPendingChecks=Object.freeze(['hardGates','translation','cta','publishLock']);
export function createFinancialConsolidationInspectionPlan(){
 return{
  schemaVersion:1,
  mode:'offline-preview',
  code:'FINANCIAL_CONSOLIDATION_INSPECTION_PLAN',
  status:'NOT_EXECUTED',
  entrypoint:'scripts/test-financial-consolidation.mjs',
  loadsEnvironment:false,
  opensConnections:false,
  executesSql:false,
  installedSchemaChecked:false,
  financialAuthorizationChecked:false,
  inspections:financialConsolidationCatalogInspections.map(({id,query,expectedCount})=>({id,status:'NOT_CHECKED',query,parameters:[],expected:{field:'n',comparison:'equals',value:expectedCount}})),
  pendingChecks:financialConsolidationPendingChecks.map(name=>({name,status:'NOT_CHECKED'})),
  note:'Plan offline: no se consultó el catálogo ni se verificaron permisos, traducción, ajustes o bloqueos de consolidación.'
 };
}

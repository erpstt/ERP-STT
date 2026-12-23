// Data-only metadata plan. This module does not resolve a target or run SQL.
export const openingBalanceFunctionNames=Object.freeze([
 'opening_balance_options','opening_balance_validate','opening_balance_preview',
 'opening_balance_post','opening_balance_reverse','opening_date_hard_lock'
]);
export const openingBalanceColumnExpectations=Object.freeze([
 Object.freeze({table:'journal_line',column:'historical_exchange_rate'}),
 Object.freeze({table:'journal_line',column:'original_currency_id'}),
 Object.freeze({table:'journal_line',column:'opening_balance_line_id'}),
 Object.freeze({table:'invoice',column:'opening_run_id'}),
 Object.freeze({table:'invoice',column:'is_opening_balance'}),
 Object.freeze({table:'supplier_invoice',column:'opening_run_id'}),
 Object.freeze({table:'supplier_invoice',column:'is_opening_balance'})
]);
export const openingBalanceMetadataQueries=Object.freeze({
 functions:"select count(*)::int n from pg_proc where proname in('opening_balance_options','opening_balance_validate','opening_balance_preview','opening_balance_post','opening_balance_reverse','opening_date_hard_lock')",
 triggers:"select count(*)::int n from pg_trigger where not tgisinternal and tgname like'opening_lock_%'",
 columns:"select count(*)::int n from information_schema.columns where(table_name='journal_line'and column_name in('historical_exchange_rate','original_currency_id','opening_balance_line_id'))or(table_name in('invoice','supplier_invoice')and column_name in('opening_run_id','is_opening_balance'))"
});
export function createOpeningBalanceInspectionPlan(){
 return{
  schemaVersion:1,
  mode:'offline-preview',
  code:'OPENING_BALANCE_INSPECTION_PLAN',
  status:'NOT_EXECUTED',
  entrypoint:'scripts/opening-balance-tests.mjs',
  loadsEnvironment:false,
  opensConnections:false,
  executesSql:false,
  installedSchemaChecked:false,
  inspectionCount:3,
  inspections:[
   {id:'functions',kind:'catalog-metadata-select',status:'NOT_CHECKED',query:openingBalanceMetadataQueries.functions,parameters:[],expectation:{comparison:'equal',count:6},names:[...openingBalanceFunctionNames]},
   {id:'triggers',kind:'catalog-metadata-select',status:'NOT_CHECKED',query:openingBalanceMetadataQueries.triggers,parameters:[],expectation:{comparison:'at-least',count:6},nameFilter:{operator:'LIKE',pattern:'opening_lock_%',excludesInternal:true}},
   {id:'columns',kind:'catalog-metadata-select',status:'NOT_CHECKED',query:openingBalanceMetadataQueries.columns,parameters:[],expectation:{comparison:'equal',count:7},columns:openingBalanceColumnExpectations.map(column=>({...column}))}
  ],
  metadataScope:{functionNamespaceRestricted:false,triggerRelationRestricted:false,triggerNameFilterUsesSqlLikeWildcards:true,columnTableSchemaRestricted:false},
  note:'Plan offline: no se consultó ninguna base de datos. Los conteos de metadata no acreditan instalación, contabilización, reversión, bloqueos ni permisos.'
 };
}

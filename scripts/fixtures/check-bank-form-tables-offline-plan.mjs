// Data-only inspection plan. This module never resolves a target or executes SQL.
export const bankFormTableNames=Object.freeze([
 'department_subsidiaries','class_subsidiaries','financial_creditor_subsidiaries',
 'related_company_subsidiaries','entity_subsidiaries','customer_currencies',
 'supplier_currencies','chart_accounts','fiscal_periods','currencies','exchange_rates',
 'departments','cost_centers','classes','financial_creditors','related_companies',
 'customers','suppliers','employees'
]);
export const bankFormCatalogQuery='select table_name from information_schema.tables where table_schema=$1 and table_name=any($2)';
export function createBankFormTableInspectionPlan(){
 return{
  schemaVersion:1,
  mode:'offline-preview',
  code:'BANK_FORM_TABLE_INSPECTION_PLAN',
  status:'NOT_EXECUTED',
  entrypoint:'scripts/check-bank-form-tables.mjs',
  loadsEnvironment:false,
  opensConnections:false,
  executesSql:false,
  installedSchemaChecked:false,
  tableCount:bankFormTableNames.length,
  tables:bankFormTableNames.map(name=>({name,status:'NOT_CHECKED'})),
  inspection:{kind:'catalog-metadata-select',query:bankFormCatalogQuery,parameters:['public',[...bankFormTableNames]]},
  note:'Plan offline: no se consultó ninguna base de datos ni se comprobó la existencia de las tablas.'
 };
}

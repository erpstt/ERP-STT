// Offline metadata plan; neither catalog checks nor financial actions execute.
if(process.argv.length!==2){process.stderr.write('Offline financial consolidation inspection accepts no arguments.\n');process.exit(2);}
const{createFinancialConsolidationInspectionPlan}=await import('./fixtures/financial-consolidation-offline-plan.mjs');
process.stdout.write(JSON.stringify(createFinancialConsolidationInspectionPlan())+'\n');

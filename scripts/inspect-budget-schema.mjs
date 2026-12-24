// Offline budget inspection plan. No remote execution mode is available.
if(process.argv.length!==2){process.stderr.write('Offline budget schema inspection accepts no arguments.\n');process.exit(2);}
const{createBudgetSchemaInspectionPlan}=await import('./fixtures/inspect-budget-schema-offline-plan.mjs');
process.stdout.write(JSON.stringify(createBudgetSchemaInspectionPlan())+'\n');

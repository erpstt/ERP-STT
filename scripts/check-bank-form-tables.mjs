// Offline catalog-inspection plan. No remote execution mode is available.
if(process.argv.length!==2){process.stderr.write('Offline bank form table inspection accepts no arguments.\n');process.exit(2);}
const{createBankFormTableInspectionPlan}=await import('./fixtures/check-bank-form-tables-offline-plan.mjs');
process.stdout.write(JSON.stringify(createBankFormTableInspectionPlan())+'\n');

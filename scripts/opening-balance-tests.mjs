// Offline metadata-inspection plan. No connected execution mode is available.
if(process.argv.length!==2){process.stderr.write('Offline opening balance inspection accepts no arguments.\n');process.exit(2);}
const{createOpeningBalanceInspectionPlan}=await import('./fixtures/opening-balance-offline-plan.mjs');
process.stdout.write(JSON.stringify(createOpeningBalanceInspectionPlan())+'\n');

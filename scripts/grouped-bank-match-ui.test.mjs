import assert from'node:assert/strict';
import {test}from'node:test';
import {expect}from'@playwright/test';
import {bankBrowserFixture,mockReportCatalog}from'./lib/bank-browser-fixture.mjs';

async function fixture(t,{books=[-132756.35],lines=[-4067.04,-128689.31]}={}){
 const {page,baseURL}=await bankBrowserFixture(t);const calls=[];let saved=false;
 await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-group-match');localStorage.setItem('nexo_company','1');});
 const rows=books.map((amount,index)=>({id:400+index,date:'2026-11-30',reference:index===0?'71571698':'ERP-'+index,note:'Synthetic payroll',reconciliation_status:'PENDIENTE_EN_TRANSITO',deposits:Math.max(amount,0),withdrawals:Math.max(-amount,0)}));
 const statement=lines.map((amount,index)=>({statement_line_id:114+index,bank_date:'2026-11-30',reference:index===0?'4340':index===1?'71571698':'BANK-'+index,description:'Synthetic payroll statement',reconciliation_status:'PENDIENTE',amount}));
 await page.route('**/api/reports/accounting/options',route=>route.fulfill({json:{subsidiaries:[{id:1,name:'Synthetic company',currencyId:1}],currencies:[{id:1,code:'USD',symbol:'$'}],books:[],periods:[],departments:[],locations:[],classes:[],costCenters:[],accounts:[],thirdParties:[],accountGroups:[],journalOptions:{canReverse:true,modules:[]},pendingInvoiceOptions:{customers:[]},bankOptions:{accounts:[{id:12,number:'TEST-12',name:'Synthetic bank',bankName:'Synthetic bank',subsidiaryId:1,currencyId:1,currencyCode:'USD',currencySymbol:'$'}],reconciliations:[]}}}));
 await page.route('**/api/reports/accounting/bank-reconciliation',route=>{
  const f=route.request().postDataJSON(),size=Number(f.pageSize)||50,current=Number(f.page)||1;
  return route.fulfill({json:{rows:rows.slice((current-1)*size,current*size).map(row=>saved?{...row,reconciliation_status:'CONCILIADO',reconciliation_cutoff:'2026-11-30'}:row),statementLines:statement.map(row=>saved?{...row,reconciliation_status:'CONCILIADO',reconciliation_cutoff:'2026-11-30'}:row),summary:{bookBalance:0,statementBalance:0,transitPayments:0,transitDeposits:0},reconciliation:{status:'ABIERTA'},total:rows.length,page:current,pageSize:size}});
 });
 await page.route('**/api/reports/accounting/bank-reconciliation/match',async route=>{const payload=route.request().postDataJSON();calls.push(payload);saved=true;await route.fulfill({json:{result:{success:true,bankAccountId:12,cutoff:'2026-11-30'}}});});
 await mockReportCatalog(page,baseURL,'bank-reconciliation');await page.goto(baseURL+'/accounting-reports.html');await page.getByText('Bancos y Conciliación',{exact:true}).click();await page.locator('#bankCutoff').fill('2026-11-30');await page.locator('#bankCutoff').press('Tab');await page.locator('#bankView').selectOption('WORKSPACE');await expect(page.locator('#bankPendingTab')).toBeVisible();
 return{page,calls};
}

test('payroll example permits two statement checkboxes, shows matching totals, and submits one atomic group',async t=>{
 const {page,calls}=await fixture(t);const submit=page.locator('.manual-match');await expect(submit).toBeDisabled();
 await page.locator('input[name="erpMatch"][value="400"]').check();await page.locator('input[name="bankMatch"][value="114"]').check();await expect(submit).toBeDisabled();
 await page.locator('input[name="bankMatch"][value="115"]').check();await expect(page.locator('input[name="bankMatch"]:checked')).toHaveCount(2);await expect(submit).toBeEnabled();
 await expect(page.locator('.bank-match-hint')).toContainText('ERP: 1 movimiento(s)');await expect(page.locator('.bank-match-hint')).toContainText('Extracto: 2 movimiento(s)');await expect(page.locator('.bank-match-hint')).toContainText('Los montos coinciden');
 await submit.click();await expect.poll(()=>calls.length).toBe(1);assert.deepEqual(calls[0],{p_bank_account_id:12,p_cutoff:'2026-11-30',p_bank_tran_ids:[400],p_statement_line_ids:[114,115]});await expect(page.locator('.bank-action-message.success')).toContainText('Conciliación guardada');await expect(page.locator('input[name="erpMatch"],input[name="bankMatch"]')).toHaveCount(0);
});
test('many ERP movements can be selected for one bank movement',async t=>{
 const {page}=await fixture(t,{books:[10.1,20.2],lines:[30.3]});for(const value of[400,401])await page.locator('input[name="erpMatch"][value="'+value+'"]').check();await page.locator('input[name="bankMatch"]').check();await expect(page.locator('input[name="erpMatch"]:checked')).toHaveCount(2);await expect(page.locator('.manual-match')).toBeEnabled();await page.locator('input[name="erpMatch"][value="400"]').uncheck();await expect(page.locator('.manual-match')).toBeDisabled();await page.locator('#clearBankMatchSelection').click();await expect(page.locator('input[name="erpMatch"]:checked,input[name="bankMatch"]:checked')).toHaveCount(0);
});
test('both sides retain multiple selections across pages and support many-to-many totals',async t=>{
 const books=Array.from({length:52},()=>10),lines=Array.from({length:52},()=>10);const {page,calls}=await fixture(t,{books,lines});
 for(const [name,values]of[['erpMatch',[400,401]],['bankMatch',[114,115]]])for(const value of values)await page.locator('input[name="'+name+'"][value="'+value+'"]').check();
 await page.locator('#next').click();for(const [name,value]of[['erpMatch',451],['bankMatch',165]])await page.locator('input[name="'+name+'"][value="'+value+'"]').check();
 await expect(page.locator('.bank-match-hint')).toContainText('ERP: 3 movimiento(s)');await expect(page.locator('.bank-match-hint')).toContainText('Extracto: 3 movimiento(s)');await page.locator('#prev').click();await expect(page.locator('input[name="erpMatch"]:checked')).toHaveCount(2);await expect(page.locator('input[name="bankMatch"]:checked')).toHaveCount(2);await page.locator('.manual-match').click();await expect.poll(()=>calls.length).toBe(1);assert.deepEqual(calls[0].p_bank_tran_ids,[400,401,451]);assert.deepEqual(calls[0].p_statement_line_ids,[114,115,165]);
});
test('a mismatch cannot submit and a changed cutoff clears the selection',async t=>{
 const {page,calls}=await fixture(t,{books:[30],lines:[29.99]});await page.locator('input[name="erpMatch"]').check();await page.locator('input[name="bankMatch"]').check();await expect(page.locator('.manual-match')).toBeDisabled();await expect(page.locator('.bank-match-hint')).toContainText('Los totales no coinciden');assert.equal(calls.length,0);await page.locator('#bankCutoff').fill('2026-11-29');await page.locator('#bankCutoff').press('Tab');await expect(page.locator('input[name="erpMatch"]:checked,input[name="bankMatch"]:checked')).toHaveCount(0);
});

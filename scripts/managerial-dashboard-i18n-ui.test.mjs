import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import ExcelJS from 'exceljs';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';

const kinds=['sales','purchases','manual','automatic','collections','payments','transfers','other','requests','approvals'];
function fixture(filters){return{
 company:{id:1,name:'EMPRESA DE PRUEBAS',currency:'USD'},month:filters.month,previousMonth:'2026-11',filters,
 roles:[{id:1,name:'Todos los roles'}],users:[{id:10,name:'Todos los usuarios',active:false,roleIds:[1]}],
 kpis:kinds.map((key,i)=>({key,label:'Etiqueta española recibida del servidor',icon:'+',count:10+i,previous:i===0?0:10,variation:12.5,amounts:i===2||i===3||i===9?[]:[{currency:'USD',total:123456.78}]})),
 total:145,previousTotal:100,daily:[{date:filters.month+'-01',total:10,values:Object.fromEntries(kinds.map(k=>[k,1]))}],
 activity:[{name:'Todos los usuarios',roles:'Todos los roles',historical:true,logins:2,last_login:'2026-12-20T10:30:00',...Object.fromEntries(kinds.map((k,i)=>[k,10+i])),total:145},{owner_key:'system',user_id:null,name:'Proceso de sistema / integración',roles:'Sin rol histórico',historical:true,logins:0,last_login:null,...Object.fromEntries(kinds.map(k=>[k,0])),total:0}],
 loginCount:2,loginUsers:1,loginTimezone:'UTC-05:00',historicalRoleCount:1,unidentifiedCount:0,openingCount:0,generatedAt:'2026-12-20T18:00:00Z'
};}

test('dashboard translates static and dynamic UI and exports while preserving data, filters and chart selection',{timeout:45000},async t=>{
 const {page,baseURL}=await bankBrowserFixture(t,{viewport:{width:1500,height:1100}});const calls=[],errors=[];page.on('pageerror',e=>errors.push(e.message));let denied=false;
 await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-dashboard-i18n');localStorage.setItem('gentia_language','en');});
 const html=(await readFile('public/managerial-dashboard.html','utf8')).replace('</head>','<script type="module" src="/i18n.js"></script></head>');
 await page.route('**/managerial-dashboard.html',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await page.route('**/api/**',r=>{assert.equal(new URL(r.request().url()).pathname,'/api/dashboard/managerial');const input=r.request().postDataJSON();calls.push(input);return r.fulfill(denied?{status:403,json:{error:{message:'El rol activo no tiene acceso al Dashboard o a la sociedad seleccionada.'}}}:{json:fixture(input)});});
 const locale=async code=>{const before=calls.length;await page.evaluate(code=>window.GentiaI18n.setLocale(code),code);assert.equal(calls.length,before,'Locale changes must not query the backend');};
 await page.goto(baseURL+'/managerial-dashboard.html');await page.waitForFunction(()=>window.GentiaI18n?.initialized);await expect(page.locator('#dashboard')).toBeVisible();
 await expect(page.locator('h1')).toHaveText('Your company’s activity, in perspective.');
 await expect(page.locator('.filters label').first()).toHaveText('Active company');
 await expect(page.locator('#role option').first()).toHaveText('All roles');await expect(page.locator('#role option').nth(1)).toHaveText('Todos los roles');await expect(page.locator('#user option').nth(1)).toHaveText('Todos los usuarios · Historical');
 await expect(page.locator('#kpis')).toContainText('Sales invoices');await expect(page.locator('#kpis')).toContainText('Automatic entries');await expect(page.locator('#kpis')).toContainText('Approved decisions');await expect(page.locator('#kpis')).toContainText('123,456.78');await expect(page.locator('#kpis')).not.toContainText('Etiqueta española');
 await expect(page.locator('#activity')).toContainText('System / integration process');await expect(page.locator('#activity')).toContainText('Historical role unavailable');
 await page.locator('#monthYear').selectOption('2026');await page.waitForFunction(()=>!document.getElementById('refresh').disabled);await page.locator('#monthName').selectOption('12');await page.waitForFunction(()=>!document.getElementById('refresh').disabled);await page.locator('#role').selectOption('1');await page.waitForFunction(()=>!document.getElementById('refresh').disabled);await page.locator('#user').selectOption('10');await page.waitForFunction(()=>!document.getElementById('refresh').disabled);
 await page.locator('[data-kind="sales"]').click();await expect(page.locator('#dailyTitle')).toHaveText('Trend · Sales invoices');await expect(page.locator('#daily svg')).toHaveAttribute('aria-label','Daily records for December 2026');
 await page.locator('#search').fill('Todos');const originalCount=await page.locator('#total').textContent();
 const englishDownload=page.waitForEvent('download');await page.locator('#excel').click();const english=new ExcelJS.Workbook();await english.xlsx.readFile(await(await englishDownload).path());const sheet=english.getWorksheet('Activity');assert.ok(sheet);assert.equal(sheet.getCell('A1').value,'EMPRESA DE PRUEBAS');assert.equal(sheet.getCell('A5').value,'User');assert.equal(sheet.getCell('A6').value,'Todos los usuarios');assert.equal(sheet.getCell('B6').value,'Todos los roles');assert.equal(sheet.getCell('E6').value,10);assert.equal(sheet.getCell('O7').value.result,145);assert.ok(english.getWorksheet('Criteria'));
 await page.locator('.methodology summary').click();await expect(page.locator('.methodology')).toContainText('Payment requests: one per request');await expect(page.locator('.methodology')).not.toContainText('decisi?n');await mkdir('.task-tmp/dashboard-i18n-review',{recursive:true});await page.screenshot({path:'.task-tmp/dashboard-i18n-review/dashboard-en.png',fullPage:true});
 await locale('pt');await expect(page.locator('h1')).toHaveText('A atividade da sua empresa, em perspectiva.');await expect(page.locator('#dailyTitle')).toHaveText('Evolução · Faturas de venda');await expect(page.locator('#periodTitle')).toHaveText('dezembro de 2026');await expect(page.locator('#monthName option:checked')).toHaveText('dezembro');await expect(page.locator('#kpis')).toContainText('123.456,78');await expect(page.locator('#comparison')).toContainText('em relação a novembro de 2026');
 await expect(page.locator('#role')).toHaveValue('1');await expect(page.locator('#user')).toHaveValue('10');await expect(page.locator('#month')).toHaveValue('2026-12');await expect(page.locator('#search')).toHaveValue('Todos');await expect(page.locator('[data-kind="sales"]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('#total')).toHaveText(originalCount);await expect(page.locator('#activity')).toContainText('Todos los usuarios');await expect(page.locator('#activity')).toContainText('Todos los roles');await expect(page.locator('#activity')).toContainText('20/12/2026');
 const csvDownload=page.waitForEvent('download');await page.locator('#csv').click();const csv=await readFile(await(await csvDownload).path(),'utf8');assert.match(csv,/'?"Usuário","Perfil","Acessos ao sistema"/);assert.ok(csv.includes('"Todos los usuarios","Todos los roles"'));
 await page.screenshot({path:'.task-tmp/dashboard-i18n-review/dashboard-pt.png',fullPage:true});await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:'.task-tmp/dashboard-i18n-review/dashboard-pt-mobile.png',fullPage:true});
 await page.locator('#search').fill('sin coincidencias');await expect(page.locator('#activity')).toContainText('Não há atividade');await locale('es');await expect(page.locator('#activity')).toContainText('No hay actividad');await expect(page.locator('#dailyTitle')).toHaveText('Evolución · Facturas de venta');
 denied=true;await page.locator('#refresh').click();await expect(page.locator('#message')).toContainText('El rol activo');await locale('en');await expect(page.locator('#message')).toHaveText('The active role cannot access the dashboard or the selected company.');await expect(page.locator('#dashboard')).toBeHidden();assert.deepEqual(errors,[]);
});

test('dashboard locale keys and named parameters match in Spanish, English and Portuguese',async()=>{
 const dictionaries=await Promise.all(['es','en','pt'].map(async l=>JSON.parse(await readFile(`public/locales/modules/dashboard/${l}.json`,'utf8')).managerialDashboard));
 for(const d of dictionaries.slice(1))assert.deepEqual(Object.keys(d),Object.keys(dictionaries[0]));
 for(const[key,source]of Object.entries(dictionaries[0]))for(const d of dictionaries.slice(1)){assert.ok(d[key].trim());assert.deepEqual([...d[key].matchAll(/\{\w+\}/g)].map(m=>m[0]).sort(),[...source.matchAll(/\{\w+\}/g)].map(m=>m[0]).sort(),key);}
});

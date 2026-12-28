import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
import {supportDb} from './fixtures/support-db.mjs';

test('support translations preserve case content, option values and drafts across English, Portuguese and Spanish', {timeout:60000}, async t=>{
 const db=await supportDb();t.after(()=>db.close());
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) d',[a,JSON.stringify(p)])).rows[0].d;
 const {page,baseURL}=await bankBrowserFixture(t);
 const errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-i18n-user');localStorage.setItem('gentia_language','en');});
 const html=(await readFile('public/support.html','utf8')).replace('</head>','<script type="module" src="/i18n.js"></script></head>');
 await page.route('**/support.html*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 const sample={id:17,number:'GNT-SOP-0000017',subject:'Mis casos',description:'Media: descripción en español <img src=x>',subsidiary_name:'Empresa de pruebas',requester_name:'Resuelto',requester_email:'prueba@example.com',assignee_email:'responsable@example.com',category_name:'Consulta funcional',priority:'MEDIA',status:'RESUELTO',country_name:'Costa Rica',area_name:'Contabilidad',created_at:'2026-12-01T16:00Z',updated_at:'2026-12-02T16:00Z',version:1,sla:{response_state:'CUMPLIDO',resolution_state:'CUMPLIDO',timezone:'America/Costa_Rica',first_response_due_at:'2026-12-01T18:00Z',resolution_due_at:'2026-12-02T18:00Z'}};
 await page.route('**/api/support/**',async route=>{
  const path=new URL(route.request().url()).pathname,a=path.slice('/api/support/'.length),p=route.request().postDataJSON();calls.push(a);
  if(a==='options')return route.fulfill({json:await action(a,p)});
  if(a==='list')return route.fulfill({json:{cases:[sample],counts:{open:0,progress:0,resolved:1,overdue:0}}});
  if(a==='get')return route.fulfill({json:{case:sample,sla:sample.sla,messages:[{id:4,author_name:'Media',body:'Mis casos',created_at:sample.created_at,old_status:'EN_PROCESO',new_status:'RESUELTO'}],events:[],attachments:[],notifications:[]}});
  if(a==='csat-history')return route.fulfill({json:{surveys:[{status:'RESPONDIDA',score:5,comment:'Mis casos',resolved_at:sample.created_at,answered_at:sample.updated_at,deliveries:[]}]}});
  if(a==='quality/settings')return route.fulfill({status:503,json:{error:{message:'No fue posible completar la operación.'}}});
  if(a==='academy')return route.fulfill({json:{url:'https://claude.ai/artifact/synthetic-i18n'}});
  if(a==='dashboard')return route.fulfill({json:{summary:{total:1,resolved:1,pending:0,new:0,in_progress:0,waiting:0,overdue:0},options:{subsidiaries:[],areas:[],categories:[],assignees:[]},meta:{as_of:sample.updated_at,timezone:'America/Costa_Rica',date_from:'2026-12-01',date_to:'2026-12-28',chart_from:'2026-12-01',chart_to:'2026-12-28',grain:'day'},states:[{code:'RESUELTO',total:1}],areas:[],categories:[],priorities:[{code:'MEDIA',total:1,pending:0,resolved:1}],aging:[{label:'Menos de 1 día',total:0}],assignees:[],attention:[],series:[]}});
  assert.fail('Unexpected synthetic API call: '+a);
 });
 const locale=async code=>{const before=calls.length;await page.evaluate(code=>window.GentiaI18n.setLocale(code),code);assert.equal(calls.length,before,'Changing locale must not refetch or submit');};
 await page.goto(baseURL+'/support.html');await page.waitForFunction(()=>window.GentiaI18n?.initialized);await page.locator('[data-case="17"]').waitFor();
 await expect(page.locator('h1')).toHaveText('Support center');
 await expect(page.locator('#rows .badge').nth(0)).toHaveText('Medium');
 await expect(page.locator('#rows .badge').nth(1)).toHaveText('Resolved');
 await expect(page.locator('#rows .badge').nth(2)).toHaveText('Met');
 await expect(page.locator('#rows')).toContainText('Mis casos');
 const values=await page.locator('#statusFilter option').evaluateAll(nodes=>nodes.map(n=>n.value));
 await locale('pt');await expect(page.locator('h1')).toHaveText('Central de suporte');await expect(page.locator('#rows .badge').nth(0)).toHaveText('Média');
 assert.deepEqual(await page.locator('#statusFilter option').evaluateAll(nodes=>nodes.map(n=>n.value)),values);
 await page.locator('[data-case="17"]').click();await expect(page.locator('#detailDialog')).toBeVisible();
 await expect(page.locator('#caseSubject')).toHaveText('Mis casos');await expect(page.locator('#caseDescription')).toHaveText(sample.description);assert.equal(await page.locator('#caseDescription img').count(),0);
 await page.locator('#replyBody').fill('Borrador sin enviar');await locale('en');
 await expect(page.locator('#caseSubject')).toHaveText('Mis casos');await expect(page.locator('#replyBody')).toHaveValue('Borrador sin enviar');await expect(page.locator('#caseCsat')).toContainText('Mis casos');await expect(page.locator('#caseSummary')).toContainText('Priority');
 await page.locator('#detailDialog [data-close]').first().click();await page.locator('#newCase').click();await expect(page.locator('#createDialog')).toBeVisible();
 await page.locator('#subject').fill('Consulta escrita en español');
 await page.locator('#createFiles').setInputFiles({name:'Mis casos.txt',mimeType:'text/plain',buffer:Buffer.from('texto de prueba')});
 await locale('pt');await expect(page.locator('#subject')).toHaveValue('Consulta escrita en español');await expect(page.locator('#createFileNames')).toContainText('Mis casos.txt');await expect(page.locator('#createAttachmentStatus')).toHaveText('1 de 3 arquivos');
 await mkdir('.task-tmp/support-i18n-review',{recursive:true});await page.screenshot({path:'.task-tmp/support-i18n-review/create-pt.png',fullPage:true});
 await page.locator('#createDialog [data-close]').first().click();await locale('es');await expect(page.locator('h1')).toHaveText('Centro de soporte');await expect(page.locator('#rows .badge').nth(0)).toHaveText('Media');
 await page.locator('[data-tab="settings"]').click();await page.locator('#holidayCount').waitFor();await page.locator('.quality-targets summary').click();await page.locator('#qualityTarget_sla_green').fill('97');await locale('en');await expect(page.locator('#qualityTarget_sla_green')).toHaveValue('97');await expect(page.locator('#workdays')).toContainText('Monday');
 await page.screenshot({path:'.task-tmp/support-i18n-review/settings-en.png',fullPage:true});
 await page.locator('[data-tab="dashboard"]').click();await expect(page.locator('#dashKpis')).toContainText('Cases received');await expect(page.locator('#dashTrendRange')).toContainText('Daily');await expect(page.locator('#dashStates')).toContainText('Resolved');await expect(page.locator('#dashPriorities')).toContainText('Medium');await expect(page.locator('#dashAging')).toContainText('Less than 1 day');await page.screenshot({path:'.task-tmp/support-i18n-review/dashboard-en.png',fullPage:true});
 await page.locator('[data-tab="catalogs"]').click();await page.locator('#addCatalog').click();await expect(page.locator('#catalogTitle')).toHaveText('Add item');await page.locator('#catalogName').fill('Nombre de prueba sin guardar');await locale('pt');await expect(page.locator('#catalogName')).toHaveValue('Nombre de prueba sin guardar');await page.locator('#catalogDialog [data-close]').first().click();
 await page.locator('[data-tab="academy"]').click();await expect(page.locator('#academyTitle')).toHaveText('Academia Gentia');await locale('en');await expect(page.locator('#academyTitle')).toHaveText('Gentia Academy');
 await page.locator('[data-tab="mine"]').click();await page.screenshot({path:'.task-tmp/support-i18n-review/cases-en.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(errors,[]);assert.ok(calls.every(a=>['options','list','get','csat-history','quality/settings','dashboard','academy'].includes(a)));
});

test('public satisfaction form translates UI without changing the case, score or comment', {timeout:30000},async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);let reads=0;
 await page.addInitScript(()=>localStorage.setItem('gentia_language','en'));
 await page.route('**/encuesta/**',async r=>r.fulfill({contentType:'text/html; charset=utf-8',body:await readFile('public/support-survey.html','utf8')}));
 await page.route('**/api/public/support-survey',r=>{assert.equal(r.request().postDataJSON().action,'read');reads++;return r.fulfill({json:{status:'ENVIADA',number:'GNT-SOP-0000017',title:'Mis casos',assignee:'Media',resolved_at:'2026-12-01T16:00Z',expires_at:'2026-12-30T16:00Z',timezone:'America/Costa_Rica'}});});
 await page.goto(baseURL+'/encuesta/'+'a'.repeat(64));await page.waitForFunction(()=>window.GentiaI18n?.initialized);await expect(page.locator('#surveyForm')).toBeVisible();await expect(page.locator('#surveyOwner')).toHaveText('Owner: Media');await expect(page.locator('#surveyComment')).toHaveAttribute('placeholder','Share your experience with us.');
 await page.locator('input[value="5"]').check();await page.locator('#surveyComment').fill('Comentario escrito en español');await page.evaluate(()=>window.GentiaI18n.setLocale('pt'));await expect(page.locator('#surveyTitle')).toHaveText('Mis casos');await expect(page.locator('#surveyComment')).toHaveValue('Comentario escrito en español');await expect(page.locator('input[value="5"]')).toBeChecked();await expect(page.locator('#surveyOwner')).toHaveText('Responsável: Media');await expect(page.locator('#surveyResolved')).not.toContainText('diciembre');assert.equal(reads,1);
 await mkdir('.task-tmp/support-i18n-review',{recursive:true});await page.screenshot({path:'.task-tmp/support-i18n-review/survey-pt.png',fullPage:true});
});

test('support dictionaries have matching keys and interpolation parameters', async()=>{
 const dictionaries=await Promise.all(['es','en','pt'].map(async l=>JSON.parse(await readFile(`public/locales/modules/support/${l}.json`,'utf8')).support));
 for(const d of dictionaries.slice(1))assert.deepEqual(Object.keys(d),Object.keys(dictionaries[0]));
 for(const [key,source]of Object.entries(dictionaries[0]))for(const d of dictionaries.slice(1)){assert.ok(d[key].trim());assert.deepEqual([...d[key].matchAll(/\{p\d+\}/g)].map(m=>m[0]).sort(),[...source.matchAll(/\{p\d+\}/g)].map(m=>m[0]).sort(),key);}
});



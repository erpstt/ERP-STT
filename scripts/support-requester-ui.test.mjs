import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {workspaceShellLayoutFixture} from './lib/workspace-shell-layout-fixture.mjs';

const options={permissions:{manage:false,canCreate:true,canReply:true},user:{id:1,name:'Ana Pérez',email:'ana@example.com'},subsidiaries:[{id:1,name:'Empresa Ecuador',country:'Ecuador'}],catalogs:[{id:1,kind:'area',name:'Contabilidad',code:'CON',active:true},{id:2,kind:'category',name:'Consulta funcional',code:'CONSULTA',active:true}]};
test('requester: own cases, automatic identity, status and replies without management controls',{timeout:60000},async t=>{
 const root=resolve('public'),server=createServer(async(req,res)=>{try{const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!path.startsWith(root+sep))throw Error();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[extname(path)]||'text/html; charset=utf-8');res.end(await readFile(path));}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:1000}});await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic-requester'));
 const errors=[],calls=[],messages=[];page.on('pageerror',e=>errors.push(e.message));let created=false;
 const c={id:9,number:'GNT-SOP-0000009',subject:'Consulta sobre mi reporte',description:'Necesito ayuda para interpretar este reporte.',subsidiary_name:'Empresa Ecuador',country_name:'Ecuador',requester_name:'Ana Pérez',requester_email:'ana@example.com',assignee_name:'Danny Valderrama',assignee_email:'danny@example.com',priority:'MEDIA',status:'NUEVO',category_name:'Consulta funcional',area_name:'Contabilidad',version:1,created_at:'2026-11-30T12:00:00Z',updated_at:'2026-11-30T12:00:00Z'};
 await page.route('**/api/support/**',async route=>{const req=route.request(),action=new URL(req.url()).pathname.split('/').pop();if(req.method()==='GET')return route.fulfill({body:'%PDF-1.7\nexample',contentType:'application/pdf'});const p=req.postDataJSON();calls.push({action,p});let data;
  if(action==='options')data=options;
  else if(action==='list'){assert.equal(p.scope,'mine');data={cases:created?[c]:[],counts:{open:created?1:0,progress:0,resolved:0}};}
  else if(action==='create'){created=true;assert.equal(p.subsidiary_id,'1');assert.equal('requester_id' in p,false);assert.equal('assignee_id' in p,false);data={id:9,number:c.number};}
  else if(action==='get')data={case:c,messages,attachments:[{id:1,case_id:9,message_id:null,name:'consulta.pdf',size:20}],notifications:[],events:[]};
  else if(action==='reply'){assert.equal('status' in p,false);const old=c.status;if(['RESUELTO','ESPERANDO_USUARIO'].includes(c.status))c.status='EN_PROCESO';c.version++;messages.push({id:messages.length+1,author_name:'Ana Pérez',body:p.body,old_status:old,new_status:c.status,created_at:c.updated_at});data={id:9,number:c.number};}
  else throw Error('Unexpected requester action: '+action);
  await route.fulfill({json:data});
 });
 await page.goto(`http://127.0.0.1:${server.address().port}/support.html?view=settings`);await page.locator('#newCase:not([disabled])').waitFor();
 await expect(page.locator('#listTitle')).toHaveText('Mis casos');await expect(page.locator('[data-tab=mine]')).toBeVisible();assert.equal(await page.locator('[data-support-staff]:visible').count(),0);assert.equal(calls.some(x=>['dashboard','settings-save'].includes(x.action)),false);
 await page.locator('#newCase').click();await page.locator('#createDialog[open]').waitFor();assert.equal(await page.locator('#requester').inputValue(),'Ana Pérez');assert.equal(await page.locator('#requesterEmail').inputValue(),'ana@example.com');await page.locator('#company').selectOption('1');assert.equal(await page.locator('#country').inputValue(),'Ecuador');await page.locator('#area').selectOption('1');await page.locator('#category').selectOption('2');await page.locator('#subject').fill(c.subject);await page.locator('#description').fill(c.description);await page.locator('#createSubmit').click();await page.locator('#detailDialog[open]').waitFor();
 await expect(page.locator('#caseSummary')).toContainText('Danny Valderrama');await expect(page.locator('#caseSummary')).toContainText('Nuevo');assert.equal(await page.locator('[data-support-staff]:visible').count(),0);assert.equal(await page.locator('#replyStatus').isDisabled(),true);
 const pending=page.waitForEvent('download');await page.locator('#caseFiles button').click();assert.equal((await pending).suggestedFilename(),'consulta.pdf');
 await page.locator('#replyBody').fill('Agrego información sobre la consulta.');await page.locator('#replySubmit').click();await expect(page.locator('#timeline')).toContainText('Agrego información');assert.equal(c.status,'NUEVO');
 c.status='ESPERANDO_USUARIO';await page.locator('#refreshDetail').click();await expect(page.locator('#requesterReplyHint')).toContainText('se reanudará');await page.locator('#replyBody').fill('Esta es la información que solicitaron.');await page.locator('#replySubmit').click();await expect(page.locator('#caseSummary')).toContainText('En proceso');
 c.status='RESUELTO';await page.locator('#refreshDetail').click();await expect(page.locator('#replySubmit')).toHaveText('Reabrir y enviar mensaje');await page.locator('#replyBody').fill('Aún necesito ayuda con este caso.');await page.locator('#replySubmit').click();await expect(page.locator('#caseSummary')).toContainText('En proceso');
 await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth),true);await mkdir('.task-tmp/support-qa',{recursive:true});await page.screenshot({path:'.task-tmp/support-qa/requester-detail-mobile.png',fullPage:true});await page.locator('#detailDialog [data-close]').first().click();assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
});

test('real Vue menu exposes personal support to an ordinary role with no module grants',{timeout:60000},async t=>{
 const{page,ready}=await workspaceShellLayoutFixture(t);
 const company={subsidiaryId:1,name:'Empresa sintética',legalName:'Empresa sintética',currencyCode:'USD',allowedCurrencyIds:[1]},role={roleId:3,name:'Contador de subsidiaria'};
 await page.route('**/api/auth/bootstrap',route=>route.fulfill({json:{bootstrapVersion:1,user:{id:1,userId:1,name:'Ana Pérez',email:'ana@example.com'},locale:'es',languages:[{locale:'es',name:'Español',isActive:true}],roles:[role],activeRole:role,roleAccess:{isAdmin:false,grants:[],modules:[]},companies:[company],activeCompany:company,requiresCompanySelection:false}}));
 await page.route('**/api/support/**',route=>{const action=new URL(route.request().url()).pathname.split('/').pop();assert.ok(['options','list'].includes(action));return route.fulfill({json:action==='options'?options:{cases:[],counts:{open:0,progress:0,resolved:0}}});});
 await page.reload();await ready();await page.locator('#moduleSidebar .nav-link').filter({hasText:'Soporte'}).click();
 await expect(page.locator('#moduleSidebar .nav-children a').filter({hasText:'Casos de soporte'})).toBeVisible();assert.equal(await page.locator('#moduleSidebar .nav-children a').filter({hasText:'Dashboard de soporte'}).count(),0);assert.equal(await page.locator('#moduleSidebar .nav-children a').filter({hasText:'Áreas y categorías'}).count(),0);
 await page.locator('#moduleSidebar .nav-children a').filter({hasText:'Casos de soporte'}).click();const iframe=page.locator('.embedded-workspace iframe');await iframe.waitFor();const frame=await(await iframe.elementHandle()).contentFrame();await expect(frame.locator('#listTitle')).toHaveText('Mis casos');await expect(frame.locator('#newCase')).toBeEnabled();
});

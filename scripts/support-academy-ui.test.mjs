import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {expect} from '@playwright/test';
import {bankBrowserFixture} from './lib/bank-browser-fixture.mjs';
import {workspaceShellLayoutFixture} from './lib/workspace-shell-layout-fixture.mjs';
const academyUrl='https://claude.ai/artifact/5LAvduq98vxVt4h2sZ6ck1';
const options=manage=>({permissions:{manage,canCreate:true,canReply:true},user:{id:1,name:'Usuario de demostración',email:'demo@example.test'},subsidiaries:[],catalogs:[],assignees:[]});
async function supportRoutes(page,{manage=true,deny=false}={}){
 const calls=[];await page.route('**/api/support/**',async route=>{
  const request=route.request(),url=new URL(request.url());assert.equal(url.origin,new URL(page.url()).origin);assert.equal(request.method(),'POST');assert.equal(url.search,'');
  if(url.pathname==='/api/support/quality/settings'){
   assert.equal(manage,true,'Ordinary support roles must not load management settings');assert.deepEqual(request.postDataJSON(),{});calls.push('quality/settings');
   await route.fulfill({json:{settings:{updated_at:'2026-12-10T00:00:00Z',targets:{},recipient:'quality@example.invalid',enabled:false},history:[],smtpEnabled:false}});return;
  }
  const action=url.pathname.split('/').pop();assert.ok(['/api/support/options','/api/support/academy','/api/support/list'].includes(url.pathname));calls.push(action);
  if(action==='academy'&&deny){await route.fulfill({status:403,json:{error:{message:'Su sesión ya no está disponible.'}}});return;}
  const json=action==='options'?options(manage):action==='academy'?{title:'Academia Gentia',url:academyUrl}:action==='list'?{cases:[],counts:{open:0,progress:0,resolved:0}}:null;
  assert.ok(json,'Unexpected support operation '+action);await route.fulfill({json});
 });return calls;
}
test('Academia: carga solo al elegirla, sin solicitudes externas hasta abrir la nueva pestaña; diseño adaptable',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);await page.addInitScript(()=>{localStorage.setItem('nexo_token','synthetic-academy-admin');localStorage.setItem('nexo_role','1');});
 const calls=await supportRoutes(page),errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
 await page.context().route('https://claude.ai/**',async route=>{external.push(route.request());await route.fulfill({contentType:'text/html',body:'<!doctype html><title>Academia de demostración</title>'});});
 await page.goto(baseURL+'/support.html');await expect(page.locator('#listTitle')).toBeVisible();await page.waitForFunction(()=>document.body.getAttribute('aria-busy')!=='true');assert.equal(calls.includes('academy'),false);assert.equal(external.length,0);
 await page.locator('[data-tab="academy"]').click();await expect(page.locator('#openAcademy')).toBeVisible();assert.equal(calls.filter(a=>a==='academy').length,1);assert.equal(external.length,0);assert.equal(await page.locator('iframe[src*="claude"]').count(),0);
 const link=page.locator('#openAcademy');await expect(link).toHaveAttribute('href',academyUrl);await expect(link).toHaveAttribute('rel','noopener noreferrer');
 await mkdir('.task-tmp/support-academy',{recursive:true});await page.screenshot({path:'.task-tmp/support-academy/desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth),true);await page.screenshot({path:'.task-tmp/support-academy/mobile.png',fullPage:true});
 const popupPromise=page.context().waitForEvent('page');await link.click();const popup=await popupPromise;await popup.waitForURL(academyUrl);assert.equal(await popup.evaluate(()=>window.opener===null),true);assert.equal(external.length,1);assert.equal(external[0].headers().authorization,undefined);assert.equal(external[0].headers().referer,undefined);await popup.close();
 await page.evaluate(()=>localStorage.setItem('nexo_role','2'));await link.click();await expect(link).toBeHidden();await expect(page.locator('#academyStatus')).toContainText('rol cambiaron');assert.equal(external.length,1);assert.deepEqual(errors,[]);
});
test('Academia: otros roles acceden desde el enlace directo y las pestañas, sin controles de administración',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic-academy-requester'));const calls=await supportRoutes(page,{manage:false});
 await page.goto(baseURL+'/support.html?view=academy');await expect(page.locator('#openAcademy')).toBeVisible();await page.waitForFunction(()=>document.body.getAttribute('aria-busy')!=='true');
 await expect(page.locator('[data-tab="academy"]')).toBeVisible();await expect(page.locator('#academyView')).toBeVisible();assert.equal(await page.locator('[data-support-staff]:visible').count(),0);assert.equal(calls.filter(action=>action==='academy').length,1);
 await page.locator('[data-tab="mine"]').click();await expect(page.locator('#listTitle')).toHaveText('Mis casos');await page.waitForFunction(()=>document.body.getAttribute('aria-busy')!=='true');await page.locator('[data-tab="academy"]').click();await expect(page.locator('#openAcademy')).toBeVisible();assert.equal(calls.filter(action=>action==='academy').length,2);assert.equal(calls.includes('quality/settings'),false);assert.equal(await page.locator('[data-support-staff]:visible').count(),0);
});
test('Academia: un rechazo del servidor no deja un enlace habilitado',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);await page.addInitScript(()=>localStorage.setItem('nexo_token','synthetic-academy-denied'));await supportRoutes(page,{deny:true});
 await page.goto(baseURL+'/support.html?view=academy');await expect(page.locator('#academyStatus')).toContainText('sesión ya no está disponible');await expect(page.locator('#openAcademy')).toBeHidden();assert.equal(await page.locator('#openAcademy').getAttribute('href'),null);
});
test('menú real de Gentia: Academia abre para administrador y otros roles, sin habilitar gestión de soporte',async t=>{
 const {page,ready}=await workspaceShellLayoutFixture(t);const calls=await supportRoutes(page);await page.reload();await ready();
 await page.locator('#moduleSidebar .nav-link').filter({hasText:'Soporte'}).click();const menu=page.locator('#moduleSidebar .nav-children a').filter({hasText:'Academia Gentia'});await expect(menu).toBeVisible();assert.equal(calls.includes('academy'),false);
 await menu.click();const iframe=page.locator('.embedded-workspace iframe');await expect(iframe).toHaveAttribute('src',/support\.html\?view=academy/);const frame=await(await iframe.elementHandle()).contentFrame();await expect(frame.locator('#openAcademy')).toBeVisible();
 const company={subsidiaryId:1,name:'Empresa de demostración',currencyCode:'USD',allowedCurrencyIds:[1]},role={roleId:3,name:'Contador de subsidiaria'};
 await page.route('**/api/auth/bootstrap',route=>route.fulfill({json:{bootstrapVersion:1,user:{id:1,userId:1,name:'Usuario de demostración',email:'demo@example.test'},locale:'es',languages:[{locale:'es',name:'Español',isActive:true}],roles:[role],activeRole:role,roleAccess:{isAdmin:false,grants:[],modules:[]},companies:[company],activeCompany:company,requiresCompanySelection:false}}));
 await supportRoutes(page,{manage:false});await page.reload();await ready();await page.locator('#moduleSidebar .nav-link').filter({hasText:'Soporte'}).click();const academy=page.locator('#moduleSidebar .nav-children a').filter({hasText:'Academia Gentia'});await expect(academy).toBeVisible();await expect(page.locator('#moduleSidebar .nav-children a').filter({hasText:'Casos de soporte'})).toBeVisible();assert.equal(await page.locator('#moduleSidebar .nav-children a').filter({hasText:'Áreas y categorías'}).count(),0);
 await academy.click();const ordinaryFrame=await(await page.locator('.embedded-workspace iframe').elementHandle()).contentFrame();await expect(ordinaryFrame.locator('#openAcademy')).toBeVisible();assert.equal(await ordinaryFrame.locator('[data-support-staff]:visible').count(),0);
});

test('Academia: sin iniciar sesión redirige al acceso y no solicita el enlace externo',async t=>{
 const {page,baseURL}=await bankBrowserFixture(t);const calls=await supportRoutes(page,{manage:false});await page.goto(baseURL+'/support.html?view=academy');await page.waitForURL(baseURL+'/');assert.deepEqual(calls,[]);
});

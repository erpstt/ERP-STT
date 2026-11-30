import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import ExcelJS from 'exceljs';
import {scheduledReportFiles} from '../dist/modules/reports/scheduled-reports.service.js';

test('pantalla descarga Excel legible con el formato seleccionado',{timeout:20000},async t=>{
 const report={kind:'AR',company:'Ecuador',currency:'USD',cutoff:'2026-11-30',rows:[],summary:{subledger:0,advances:0,netBalance:0}};
 const [file]=await scheduledReportFiles(report,'CSV');let preview;
 const server=createServer(async(req,res)=>{
  try{const path=new URL(req.url,'http://localhost').pathname;
   if(path.startsWith('/api/reports/schedules/')){
    let body='';for await(const chunk of req)body+=chunk;
    const action=path.split('/').pop();res.setHeader('Content-Type','application/json');
    if(action==='preview'){preview=JSON.parse(body);res.end(JSON.stringify({file,cutoff:report.cutoff}));return;}
    res.end(JSON.stringify({company:{id:1,name:'Ecuador'},permissions:{view:true,create:true,edit:true,delete:true},reports:[{code:'AR',name:'Cuentas por Cobrar',category:'Operativos'}],books:[],banks:[],schedules:[],history:[],transport:{enabled:true}}));return;
   }
   const files={'/scheduled-reports.html':'text/html','/scheduled-reports.js':'text/javascript','/scheduled-reports.css':'text/css'};
   if(!files[path]){res.writeHead(404).end();return;}
   res.setHeader('Content-Type',files[path]);res.end(await readFile(new URL('../public'+path,import.meta.url)));
  }catch{res.writeHead(500).end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage({acceptDownloads:true});
 await page.goto(`http://127.0.0.1:${server.address().port}/scheduled-reports.html`);
 await page.locator('#transport').filter({hasText:'Correo corporativo activo'}).waitFor();await page.locator('#new').click();assert.equal(await page.locator('#format').inputValue(),'CSV');assert.match(await page.locator('#format option:checked').innerText(),/Excel/);
 const download=page.waitForEvent('download');await page.locator('#preview').click();const result=await download;
 assert.match(result.suggestedFilename(),/\.xlsx$/);assert.equal(preview.format,'CSV');
 const book=new ExcelJS.Workbook();await book.xlsx.readFile(await result.path());assert.equal(book.worksheets[0].getCell('A3').value,'Ecuador');
});

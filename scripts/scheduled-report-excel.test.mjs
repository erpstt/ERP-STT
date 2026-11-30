import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {scheduledReportFiles,deliverScheduledReport} from '../dist/modules/reports/scheduled-reports.service.js';

const report={kind:'AR',company:'TOTAL TALENT ECUADOR',currency:'USD',cutoff:'2026-11-30',rows:[{entity_name:'=1+1',document_number:'00123',issue_date:'2026-11-01',due_date:'2026-11-15',overdue_days:15,original_amount:1234.56,applied_amount:200,pending:1034.56}],summary:{subledger:1034.56,advances:34.56,netBalance:1000}};
for(const kind of ['AR','AP'])test(`${kind}: archivo Excel real, números, filtros y texto seguro`,async()=>{
 const files=await scheduledReportFiles({...report,kind},'CSV');
 assert.equal(files.length,1);assert.ok(files[0].fileName.endsWith('.xlsx'));
 assert.equal(files[0].mimeType,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(files[0].base64,'base64'));
 const sheet=book.worksheets[0];
 assert.equal(sheet.getCell('A3').value,report.company);
 assert.equal(sheet.getCell('A8').value,'=1+1');assert.equal(sheet.getCell('B8').value,'00123');
 assert.equal(sheet.getCell('K8').value,1034.56);assert.equal(sheet.getCell('F5').value,1000);
 assert.equal(sheet.getCell('K8').numFmt,'#,##0.00;[Red](#,##0.00);"—"');
 assert.equal(sheet.views[0].ySplit,7);assert.ok(sheet.autoFilter);
 sheet.eachRow(row=>row.eachCell(cell=>assert.notEqual(cell.type,ExcelJS.ValueType.Formula)));
});
test('envío programado adjunta Excel sin invocar PDF ni enviar correo real',async()=>{
 let sent=0,status;
 const job={recipient:'test@example.invalid',configuration:{format:'CSV',name:'CxC Ecuador'}};
 await deliverScheduledReport(job,async()=>report,async mail=>{sent++;assert.equal(mail.attachments.length,1);assert.match(mail.attachments[0].filename,/\.xlsx$/);assert.equal(mail.attachments[0].content.subarray(0,2).toString(),'PK');return {accepted:[job.recipient]};},async()=>true,async value=>{status=value;});
 assert.equal(sent,1);assert.equal(status,'ENVIADO');
});
test('reporte vacío conserva encabezados y resumen',async()=>{
 const [file]=await scheduledReportFiles({...report,rows:[]},'CSV');const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(file.base64,'base64'));assert.match(book.worksheets[0].getCell('A8').value,/Sin documentos/);
});
test('catálogo general conserva secciones en Excel',async()=>{
 const [file]=await scheduledReportFiles({kind:'journal',title:'Diario',company:'Prueba',currency:'USD',cutoff:report.cutoff,data:{rows:[{reference:'001',debit:20,credit:20}]}},'CSV');const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(file.base64,'base64'));assert.ok(book.worksheets.length>0);
});

test('antigüedad respeta límites, agrupa clientes y concilia totales',async()=>{
 const days=[-1,0,1,30,31,60,61,90,91,120];
 const rows=days.map((d,i)=>({...report.rows[0],entity_name:i%2?'Cliente B':'Cliente A',document_number:String(i),overdue_days:d,pending:10}));
 const [file]=await scheduledReportFiles({...report,rows},'CSV');const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(file.base64,'base64'));const sheet=book.worksheets[0];
 const grand=sheet.getRow(sheet.rowCount);assert.equal(grand.getCell(1).value,'TOTAL GENERAL');
 for(let column=6;column<=10;column++)assert.equal(grand.getCell(column).value,20);assert.equal(grand.getCell(11).value,100);
 const totals=[];sheet.eachRow(row=>{if(String(row.getCell(1).value).startsWith('Total Cliente'))totals.push(row.getCell(11).value);});assert.deepEqual(totals,[50,50]);
});

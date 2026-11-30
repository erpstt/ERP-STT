import {createExcelWorkbook} from '../../core/export/excel-workbook.js';
import type {ScheduledReport} from './scheduled-reports.service.js';
import {reportSections} from './scheduled-report-renderer.js';

export async function scheduledReportExcel(report:ScheduledReport){
 const workbook=await createExcelWorkbook();
 workbook.creator='GENTIA ERP';
 const aging=['AR','AP'].includes(report.kind);
 const title=report.title||(report.kind==='AR'?'Cuentas por Cobrar':'Cuentas por Pagar');
 const groups=new Map<string,ScheduledReport['rows']>();
 for(const row of report.rows||[]){const key=row.entity_name||'Sin nombre';const group=groups.get(key)||[];group.push(row);groups.set(key,group);}
 const agingRows:unknown[][]=[],total=Array(6).fill(0) as number[],subtotalRows=new Set<number>();
 for(const [customer,rows] of [...groups.entries()].sort(([a],[b])=>a.localeCompare(b,'es'))){
  const subtotal=Array(6).fill(0) as number[];
  for(const row of rows){
   const days=Number(row.overdue_days),amount=Number(row.pending),buckets=Array(5).fill(0) as number[];
   buckets[days<=0?0:days<=30?1:days<=60?2:days<=90?3:4]=amount;
   agingRows.push([customer,row.document_number,row.issue_date,row.due_date,days,...buckets,amount]);
   [...buckets,amount].forEach((value,i)=>{subtotal[i]+=value;total[i]+=value;});
  }
  subtotalRows.add(agingRows.length);agingRows.push([`Total ${customer}`,'','','','',...subtotal]);
 }
 if(agingRows.length){subtotalRows.add(agingRows.length);agingRows.push(['TOTAL GENERAL','','','','',...total]);}
 const sections=aging?[{title:'Antigüedad por cliente',columns:[report.kind==='AR'?'Cliente':'Proveedor','Documento','Emisión','Vencimiento','Días vencidos','Actual','30 días','60 días','90 días','Más de 90 días','Saldo total'],rows:agingRows}]:reportSections(report);
 for(const [index,section] of sections.entries()){
  const sheet=workbook.addWorksheet(`${index+1} ${section.title}`.replace(/[\\/*?:\[\]]/g,' ').slice(0,31));
  sheet.properties.defaultRowHeight=21;
  sheet.addRow([]);
  sheet.addRow([title]).font={name:'Calibri',size:18,bold:true,color:{argb:'FF073574'}};
  sheet.addRow([report.company]);
  sheet.addRow([`Corte: ${report.cutoff} · Moneda: ${report.currency}`]);
  if(aging){
   sheet.addRow(['Saldo de documentos',Number(report.summary.subledger),'Anticipos disponibles',Number(report.summary.advances),'Saldo neto',Number(report.summary.netBalance)]);
   for(const column of [2,4,6])sheet.getRow(5).getCell(column).numFmt='#,##0.00;[Red](#,##0.00);"—"';
   sheet.getRow(5).font={bold:true,color:{argb:'FF073574'}};
  }
  if(aging)sheet.addRow(['Actual: sin vencer · 30 días: 1-30 · 60 días: 31-60 · 90 días: 61-90 · Más de 90 días: 91 en adelante']);
  else sheet.addRow([]);
  const header=sheet.addRow(section.columns),start=header.number;
  header.font={bold:true,color:{argb:'FFFFFFFF'}};
  header.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF073574'}};
  header.height=30;header.alignment={vertical:'middle',wrapText:true};
  for(const [rowIndex,values] of section.rows.entries()){
   const row=sheet.addRow(values.map(v=>typeof v==='number'?v:v==null?'':String(v)));
   row.eachCell(cell=>{cell.font={name:'Calibri',size:11};cell.alignment={vertical:'middle',wrapText:true};if(typeof cell.value==='number'){cell.numFmt='#,##0.00;[Red](#,##0.00);"—"';cell.alignment={horizontal:'right',vertical:'middle'};}});
   if(aging){row.getCell(5).numFmt='0';if(subtotalRows.has(rowIndex)){row.font={bold:true,color:{argb:'FF073574'}};row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFDDE8F3'}};}}
   if((row.number-start)%2===0&&(!aging||!subtotalRows.has(rowIndex)))row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F4F8'}};
  }
  sheet.autoFilter={from:{row:start,column:1},to:{row:Math.max(start,sheet.rowCount),column:section.columns.length}};
  sheet.views=[{state:'frozen',ySplit:start,showGridLines:false}];
  sheet.columns.forEach((column,i)=>{column.width=i===0?38:i===1?25:20;});
  if(!section.rows.length)sheet.addRow(['Sin documentos a la fecha de corte.']);
  sheet.pageSetup={orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:`${start}:${start}`};
 }
 return Buffer.from(await workbook.xlsx.writeBuffer());
}

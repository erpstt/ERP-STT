import {requireReportAccess,fetchReportSupabase} from './report-access.service.js';
import {getSupabaseConfig} from '../../core/database/supabase.client.js';
import {createExcelWorkbook} from '../../core/export/excel-workbook.js';
type Row=Record<string,any>;
const publicWithholdingValidations=new Set([
 'Revise las fechas y el tipo de tercero.',
 'El reporte supera 20.000 movimientos. Reduzca el período o los filtros.'
]);
export type WithholdingReport={company:string;localCurrency:string;dateFrom:string;dateTo:string;rows:Row[];summary?:Row[];supplierTotal?:number;customerTotal?:number};
async function rpc(auth:string,name:string,p?:Row){
 await requireReportAccess(auth,'withholdings');const c=getSupabaseConfig();if(!c)throw Error('Base de datos no configurada.');
 const r=await fetchReportSupabase(new URL('/rest/v1/rpc/'+name,c.url),{method:'POST',headers:{apikey:c.anonKey,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(p?{p}: {})});
 const result=await r.json();if(!r.ok){
  const validation=result?.code==='22023',message=result?.message;
  throw Object.assign(Error(validation
   ?typeof message==='string'&&publicWithholdingValidations.has(message)?message:'Revise los filtros del informe de retenciones.'
   :'No fue posible consultar las retenciones.'),{status:validation?400:500});
 }return result;
}
export const withholdingReportOptions=(auth:string)=>rpc(auth,'withholding_report_options');
export function summarizeWithholdings(report:WithholdingReport){
 const groups=new Map<string,Row>();let supplierTotal=0,customerTotal=0;
 for(const row of report.rows){
  for(const key of ['base_amount','rate_percentage','withholding_amount','exchange_rate','local_amount']){if(row[key]===null||!Number.isFinite(Number(row[key])))throw Error('La retención contiene importes no válidos.');row[key]=Number(row[key]);}
  const key=JSON.stringify([row.party_type,row.tax_type,row.tax_code,row.currency]);const item=groups.get(key)||{partyType:row.party_type,taxType:row.tax_type,taxCode:row.tax_code,currency:row.currency,count:0,base:0,amount:0,local:0};
  item.count++;item.base+=row.base_amount;item.amount+=row.withholding_amount;item.local+=row.local_amount;groups.set(key,item);
  if(row.party_type==='Proveedor')supplierTotal+=row.local_amount;else customerTotal+=row.local_amount;
 }
 return {...report,summary:[...groups.values()],supplierTotal,customerTotal};
}
export async function runWithholdingReport(auth:string,input:Row){
 await requireReportAccess(auth,'withholdings');
 const valid=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 if(!valid(input.dateFrom)||!valid(input.dateTo)||input.dateFrom>input.dateTo||!['ALL','Proveedor','Cliente'].includes(input.partyType||'ALL'))throw Object.assign(Error('Revise las fechas y el tipo de tercero.'),{status:400});
 for(const key of ['taxTypeId','taxCodeId','currencyId'])if(input[key]!==null&&input[key]!==undefined&&input[key]!==''&&(!/^[1-9][0-9]*$/.test(String(input[key]))||!Number.isSafeInteger(Number(input[key]))))throw Object.assign(Error('Seleccione filtros válidos.'),{status:400});
 return summarizeWithholdings(await rpc(auth,'run_withholding_report',input));
}
const numberFormat='#,##0.00####;[Red](#,##0.00####);"—"';
export async function buildWithholdingExcel(input:WithholdingReport){
 const report=summarizeWithholdings(input),book=await createExcelWorkbook();book.creator='GENTIA ERP';book.calcProperties.fullCalcOnLoad=true;
 const setup=(name:string,columns:string[],widths:number[])=>{
  const sheet=book.addWorksheet(name,{views:[{state:'frozen',ySplit:8,xSplit:name==='Detalle'?2:0,showGridLines:false}]});
  sheet.properties.defaultRowHeight=21;sheet.columns=widths.map(width=>({width}));
  sheet.mergeCells(2,1,2,Math.min(columns.length,8));sheet.getCell('A2').value='Reporte de retenciones';sheet.getCell('A2').font={name:'Calibri',size:20,bold:true,color:{argb:'FF073574'}};
  sheet.mergeCells(3,1,3,Math.min(columns.length,8));sheet.getCell('A3').value=report.company;sheet.getCell('A3').font={bold:true,size:12};
  sheet.mergeCells(4,1,4,Math.min(columns.length,8));sheet.getCell('A4').value=`Período: ${report.dateFrom} al ${report.dateTo} · Moneda local: ${report.localCurrency}`;
  sheet.mergeCells(6,1,6,Math.min(columns.length,8));sheet.getCell('A6').value='Retenciones vigentes contabilizadas. Importes originales separados por moneda.';sheet.getCell('A6').font={size:10,color:{argb:'FF59718A'}};
  const header=sheet.getRow(8);header.values=columns;header.height=32;header.font={bold:true,color:{argb:'FFFFFFFF'}};header.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF073574'}};header.alignment={vertical:'middle',wrapText:true};
  sheet.pageSetup={orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'8:8'};sheet.headerFooter.oddFooter='GENTIA · &P de &N';return sheet;
 };
 const summary=setup('Resumen',['Tercero','Tipo de impuesto','Código de retención','Moneda','Registros','Base sujeta','Retenido original','Retenido local'],[17,36,26,13,13,21,21,21]);
 summary.getCell('A5').value='Proveedores';summary.getCell('B5').value=report.supplierTotal;summary.getCell('D5').value='Clientes';summary.getCell('E5').value=report.customerTotal;summary.getCell('G5').value='Registros';summary.getCell('H5').value=report.rows.length;
 summary.getCell('B5').numFmt=numberFormat;summary.getCell('E5').numFmt=numberFormat;summary.getRow(5).font={bold:true,color:{argb:'FF087E70'}};
 for(const g of report.summary)summary.addRow([g.partyType,g.taxType,g.taxCode,g.currency,g.count,g.base,g.amount,g.local]);
 const detail=setup('Detalle',['Fecha','Tercero','Nombre / Razón social','Identificación','Origen','Documento de aplicación','Factura relacionada','Tipo de impuesto','Código de retención','Base de cálculo','Moneda','Base sujeta','Porcentaje','Retención original','Tipo de cambio','Retención local','Cuenta contable','Asiento'],[15,16,42,24,16,28,28,36,26,32,13,20,15,22,21,22,24,30]);
 for(const r of report.rows)detail.addRow([new Date(r.date+'T00:00:00Z'),r.party_type,r.party_name,r.tax_id,r.origin,r.document,r.invoice_number,r.tax_type,r.tax_code,r.calculation_base,r.currency,r.base_amount,r.rate_percentage,r.withholding_amount,r.exchange_rate,r.local_amount,r.account_number,r.journal_number]);
 for(const sheet of [summary,detail]){
  if(!report.rows.length){sheet.addRow(['No hay retenciones para los filtros seleccionados.']);sheet.mergeCells(9,1,9,sheet.columnCount);}
  sheet.eachRow((row,index)=>{if(index<9)return;let lines=1;row.eachCell((cell,column)=>{if(typeof cell.value==='string')lines=Math.max(lines,Math.ceil(cell.value.length/Math.max(10,(sheet.getColumn(column).width||20)-2)));});row.height=Math.max(30,Math.min(96,lines*14+8));row.alignment={vertical:'middle',wrapText:true};row.font={name:'Calibri',size:11};row.eachCell(cell=>{if(typeof cell.value==='number'){cell.numFmt=numberFormat;cell.alignment={horizontal:'right',vertical:'middle'};}if(cell.value instanceof Date)cell.numFmt='dd/mm/yyyy';});if(index%2===0)row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F4F8'}};});
  sheet.autoFilter={from:{row:8,column:1},to:{row:Math.max(8,sheet.rowCount),column:sheet.columnCount}};
 }
 summary.eachRow((row,index)=>{if(index>=9)row.getCell(5).numFmt='0';});detail.getColumn(13).numFmt='0.####"%"';detail.getColumn(15).numFmt='0.000000';
 return {fileName:`retenciones_${report.dateFrom}_${report.dateTo}.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await book.xlsx.writeBuffer())};
}
export async function exportWithholdingExcel(auth:string,input:Row){return buildWithholdingExcel(await runWithholdingReport(auth,input));}

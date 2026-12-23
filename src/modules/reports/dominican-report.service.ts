import {fetchSupabase,getSupabaseConfig} from '../../core/database/supabase.client.js';
import {requireReportAccess} from './report-access.service.js';
import {createExcelWorkbook} from '../../core/export/excel-workbook.js';
import {tryPublicAppUrl} from '../../shared/services/public-app-url.js';
import {buildDominicanReport,dominicanTxt,type ReportSource,type DominicanReport} from './dominican-report-model.js';
type Input={format?:unknown;period?:unknown;snapshotId?:unknown};
async function source(auth:string,action:string,input:Input){
 await requireReportAccess(auth,'dominican-fiscal');
 if(!['606','607'].includes(String(input.format))||typeof input.period!=='string'||!/^20\d{2}(0[1-9]|1[0-2])$/.test(input.period)||input.period<'201807')throw Object.assign(Error('Seleccione formato y período mensual válido.'),{status:400});
 if(input.snapshotId!==undefined&&(!Number.isSafeInteger(input.snapshotId)||Number(input.snapshotId)<=0))throw Object.assign(Error('Versión del reporte inválida.'),{status:400});
 const config=getSupabaseConfig();if(!config)throw Error('Base de datos no configurada.');
 const response=await fetchSupabase(new URL('/rest/v1/rpc/dominican_fiscal_report',config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify({p_action:action,p_format:input.format,p_period:input.period,p_snapshot:input.snapshotId??null})});
 const result=await response.json();
 if(!response.ok)throw Object.assign(Error(result.code==='42501'?'El rol o la subsidiaria activa no permite consultar este reporte.':result.code==='22023'?'Revise el período, el formato y los límites del reporte.':'No fue posible obtener los datos fiscales del período.'),{status:result.code==='42501'?403:result.code==='22023'?400:500});
 return result;
}
export async function dominicanReportAction(auth:string,action:string,input:Input){
 if(!['preview','txt','excel','history'].includes(action))throw Object.assign(Error('Acción fiscal inválida.'),{status:400});
 if(action==='history')return source(auth,'history',input);
 const report=buildDominicanReport(await source(auth,input.snapshotId?'get':action==='preview'?'source':'snapshot',input) as ReportSource);
 if(action==='preview')return report;
 const suffix=report.source.snapshotId?`_v${report.source.snapshotId}`:'';
 if(action==='txt')return{fileName:`DGII_F_${report.source.format}_${report.source.rnc}_${report.source.period}.TXT`,mimeType:'text/plain; charset=us-ascii',buffer:Buffer.from(dominicanTxt(report),'ascii')};
 return{fileName:`REVISION_${report.source.format}_${report.source.rnc}_${report.source.period}${suffix}.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await dominicanExcel(report)};
}
export async function dominicanExcel(report:DominicanReport){
 const wb=await createExcelWorkbook();wb.creator='GENTIA';wb.created=new Date(report.source.generatedAt||Date.now());
 const summary=wb.addWorksheet('Resumen');
 const summaryRows=[['GENTIA · REPÚBLICA DOMINICANA'],[report.source.company],['RNC',report.source.rnc],['Formato',report.source.format],['Período',report.source.period],['Versión fuente',report.source.snapshotId||'Vista previa'],['Régimen',report.source.regime||'Pendiente'],['Uso',report.noRemittance?'Control interno: no remitir 607 por e-CF':'Revisión previa a remisión'],['Errores',report.errors.length],['Registros',report.lines.length],['Base neta del mes (RD$)',report.summary.netBase/100],['ITBIS neto del mes (RD$)',report.summary.netItbis/100],['Total neto del mes (RD$)',report.summary.netTotal/100],['ITBIS retenido (RD$)',report.summary.withheldItbis/100],['ISR retenido (RD$)',report.summary.withheldIsr/100],[],...report.warnings.map(text=>[text])];summary.addRows(summaryRows);
 summary.addRow(['Total contable de documentos (RD$)',report.summary.accountingTotal/100]);summary.addRow(['Diferencia con captura conciliada (RD$)',report.summary.difference/100]);
 const detail=wb.addWorksheet('Detalle '+report.source.format);detail.addRow(['Origen','Número interno','Motivo','Signo contable',...report.headers]);
 for(const line of report.lines)detail.addRow([line.kind,line.number,line.reason,line.sign,...line.fields]);
 detail.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,detail.rowCount),column:27}};
 const issues=wb.addWorksheet('Pendientes');issues.addRow(['Origen','Número interno','Error','Abrir documento']);
 for(const error of report.errors){const origin=tryPublicAppUrl(),link=origin&&error.url?new URL(error.url,origin).toString():'';const row=issues.addRow([error.kind,error.number,error.message,link||error.url]);if(link)row.getCell(4).value={text:'Abrir documento',hyperlink:link};}
 const consumption=wb.addWorksheet('Consumo OFV');consumption.addRows([['Resumen general de facturas de consumo B02'],['Incluye todas las B02, también las registradas individualmente'],['Cantidad',report.consumption.count],['Monto facturado',report.consumption.base/100],['ITBIS',report.consumption.itbis/100],['ISC',report.consumption.selectiveTax/100],['Otros impuestos',report.consumption.otherTax/100],['Propina legal',report.consumption.legalTip/100],['Total con impuestos',report.consumption.total/100],...Object.entries(report.consumption.methods).map(([key,value])=>[key,value/100])]);
 const exclusions=wb.addWorksheet('Control de alcance');exclusions.addRow(['Origen','Número','Tratamiento']);for(const row of report.excluded)exclusions.addRow([row.kind,row.number,row.reason]);
 for(const sheet of wb.worksheets){sheet.views=[{state:'frozen',ySplit:1}];sheet.columns.forEach((column,index)=>column.width=sheet===detail?(index<4?23:Math.min(48,Math.max(19,String(detail.getRow(1).getCell(index+1).value).length+2))):index===0?40:60);sheet.eachRow((row,index)=>{row.font={name:'Aptos',size:11};row.alignment={vertical:'top',wrapText:true};if(index===1){row.font={name:'Aptos',size:11,bold:true,color:{argb:'FFFFFFFF'}};row.eachCell(cell=>cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF073B6F'}});row.height=30;}else row.height=32;});}
 for(const row of [11,12,13,14,15])summary.getRow(row).getCell(2).numFmt='#,##0.00';
 return Buffer.from(await wb.xlsx.writeBuffer());
}

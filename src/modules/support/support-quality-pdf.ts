import {supportQualityV2Pdf} from './support-quality-report-v2.js';
import PDFDocument from 'pdfkit';
import {fileURLToPath} from 'node:url';

type Row=Record<string,unknown>;
export type QualityReport={schema_version?:number;comparison?:QualityReport;comparison_rule?:string;targets?:Row;flow?:Row;aging?:Row[];last_breach_at?:string|null;last_breach_case?:string|null;csat?:Row;example?:boolean;month:string;cutoff:string;timezone:string;summary:Row;backlog:Row;areas:Row[];categories:Row[];priorities:Row[];owners:Row[];requesters?:Row[];attention:Row[];attention_count:number};
const number=(value:unknown)=>Number(value??0).toLocaleString('es-CR',{maximumFractionDigits:2});
const hours=(value:unknown)=>value===null||value===undefined?'Sin datos':`${number(value)} h`;
const labels:Record<string,string>={ALTA:'Alta',MEDIA:'Media',BAJA:'Baja',NUEVO:'Nuevo',EN_PROCESO:'En proceso',ESPERANDO_USUARIO:'Esperando al usuario',RESUELTO:'Resuelto'};
export async function supportQualityPdf(report:QualityReport):Promise<Buffer>{
 if(report.schema_version===2)return supportQualityV2Pdf(report);
 const doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:'Soporte | Informe mensual de calidad',Author:'GENTIA',Creator:'GENTIA ERP'}});
 const output=new Promise<Buffer>((resolve,reject)=>{const chunks:Buffer[]=[];doc.on('data',(chunk:Buffer)=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 const font=(weight:string)=>fileURLToPath(new URL(`../../../public/assets/pdfjs-6.5.438/standard_fonts/LiberationSans-${weight}.ttf`,import.meta.url));
 doc.registerFont('Body',font('Regular')).registerFont('Strong',font('Bold'));
 const navy='#0b3270',teal='#087f75',gray='#52677c',light='#eef4f9',width=511,bottom=770;
 let y=42;
 const text=(value:unknown,x:number,top:number,w:number,size=9,bold=false,color=navy)=>{doc.font(bold?'Strong':'Body').fontSize(size).fillColor(color).text(String(value??''),x,top,{width:w,lineGap:3});return doc.y-top;};
 const month=new Intl.DateTimeFormat('es-CR',{month:'long',year:'numeric',timeZone:'America/Costa_Rica'}).format(new Date(report.month.slice(0,10)+'T12:00:00-06:00'));
 const cutoff=new Intl.DateTimeFormat('es-CR',{dateStyle:'long',timeStyle:'short',timeZone:'America/Costa_Rica'}).format(new Date(report.cutoff));
 const page=()=>{doc.addPage();y=42;text('GENTIA  /  GESTIÓN DE CALIDAD',42,y,width,8,true,teal);y+=20;text(`Soporte · ${month}`,42,y,width,12,true);y+=28;};
 const ensure=(height:number)=>{if(y+height>bottom)page();};
 const paragraph=(value:string)=>{doc.font('Body').fontSize(9);const height=doc.heightOfString(value,{width,lineGap:3});ensure(height+10);y+=text(value,42,y,width,9,false,gray)+10;};
 const section=(title:string,explanation:string)=>{ensure(180);y+=text(title,42,y,width,15,true)+10;paragraph(explanation);};
 const table=(headers:string[],rows:unknown[][],weights:number[])=>{
  const widths=weights.map(w=>width*w/weights.reduce((a,b)=>a+b,0));
  const heading=()=>{doc.rect(42,y,width,31).fill(navy);let x=42;headers.forEach((h,i)=>{text(h,x+7,y+8,widths[i]-14,8,true,'#ffffff');x+=widths[i];});y+=31;};
  ensure(70);heading();
  if(!rows.length)rows=[['Sin casos en este grupo',...headers.slice(1).map(()=>'-')]];
  rows.forEach((row,index)=>{
   doc.font('Body').fontSize(8);const height=Math.max(29,...row.map((v,i)=>doc.heightOfString(String(v??''),{width:widths[i]-14,lineGap:3})+16));
   if(y+height>bottom){page();heading();}
   doc.rect(42,y,width,height).fill(index%2? '#ffffff':light);let x=42;row.forEach((v,i)=>{text(v,x+7,y+8,widths[i]-14,8,i===0);x+=widths[i];});y+=height;
  });y+=18;
 };
 text('GENTIA',42,y,200,15,true);if(report.example)text('VISTA PREVIA \u00b7 DATOS ILUSTRATIVOS',42,y+21,width,8,true,teal);text('INFORME MENSUAL  /  SOPORTE',275,y,278,8,true,teal);y+=40;
 y+=text('Calidad de atención',42,y,width,29,true)+8;y+=text(month.charAt(0).toUpperCase()+month.slice(1),42,y,width,17,false,teal)+18;
 doc.moveTo(42,y).lineTo(553,y).strokeColor(teal).lineWidth(3).stroke();y+=20;
 paragraph(`Corte: ${cutoff} · Hora de Costa Rica (UTC−6). Alcance: todos los casos del módulo de soporte. El envío mensual se programa el último día a las 20:00; no incluye movimientos posteriores al corte.`);
 const s=report.summary,b=report.backlog;
 const cards=[['CASOS DEL MES',number(s.total),'Casos creados desde el día 1 hasta el corte.'],['PENDIENTES DEL MES',number(s.pending),'Casos del mes cuyo estado actual no es Resuelto.'],['RESPUESTA PROMEDIO',hours(s.average_response_hours),`${number(s.response_count)} casos del mes con primera respuesta registrada.`]];
 cards.forEach(([label,value,definition],i)=>{const x=42+i*174;doc.roundedRect(x,y,163,111,7).fill(light);text(label,x+12,y+13,139,7,true,teal);text(value,x+12,y+34,139,21,true);text(definition,x+12,y+70,139,8,false,gray);});y+=132;
 section('01  Lectura ejecutiva','Los indicadores de esta sección usan la cohorte de casos creados durante el mes. Los tiempos se calculan en horas laborales según el calendario que conserva cada caso; los casos sin respuesta no se cuentan como cero.');
 table(['Indicador','Resultado','Cómo interpretarlo'],[
 ['Resueltos del mes',number(s.resolved),'Casos creados este mes que están resueltos al corte.'],
 ['Sin primera respuesta',number(s.unanswered),'Casos del mes sin una primera respuesta registrada.'],
 ['Resolución promedio',hours(s.average_resolution_hours),`Promedio de ${number(s.resolution_count)} casos resueltos del mes; considera las pausas del plazo de resolución.`],
 ['Primera respuesta en plazo',Number(s.response_count)>0?`${number(100*Number(s.response_on_time)/Number(s.response_count))}%`:'Sin datos','Primeras respuestas dentro del plazo / casos con primera respuesta.'],
 ['Pendientes acumulados',number(b.pending),'Todos los casos abiertos al corte, incluidos meses anteriores.'],
 ['Vencidos acumulados',number(b.overdue),'Pendientes con plazo vencido; excluye los casos en espera del usuario.']
 ],[29,17,54]);
 section('02  Casos por área','Distribución de los casos creados en el mes según el área registrada en cada caso. Pendientes identifica los que siguen abiertos; la participación usa el total mensual como base.');
 table(['Área','Casos','Pendientes','Participación'],report.areas.map(r=>[r.name,number(r.total),number(r.pending),Number(s.total)>0?`${number(100*Number(r.total)/Number(s.total))}%`:'0%']),[49,14,18,19]);
 section('03  Casos por categoría','Agrupa los casos creados en el mes por su categoría de origen. Permite identificar los motivos que generan más solicitudes y los que conservan trabajo pendiente.');
 table(['Categoría','Casos','Pendientes'],report.categories.map(r=>[r.name,number(r.total),number(r.pending)]),[62,18,20]);
 section('04  Casos ingresados por persona','Cantidad de casos creados durante el mes por cada solicitante. La persona que registra el caso puede ser distinta del responsable de atenderlo. La participación usa el total de casos del mes como base; solo se muestran personas con casos registrados en el período.');
 table(['Persona solicitante','Casos ingresados','Participación'],(report.requesters??[]).map(r=>[r.name,number(r.total),Number(s.total)>0?`${number(100*Number(r.total)/Number(s.total))}%`:'0%']),[55,24,21]);
 section('05  Prioridad y primera respuesta','Compara volumen y atención por prioridad para los casos del mes. La muestra indica cuántos casos tienen primera respuesta; Sin datos significa que no existe una medición disponible.');
 table(['Prioridad','Casos','Pendientes','Respuesta media','Muestra'],report.priorities.map(r=>[labels[String(r.priority)]??r.priority,number(r.total),number(r.pending),hours(r.average_response_hours),number(r.response_count)]),[22,14,18,28,18]);
 section('06  Carga por responsable','Carga según el responsable actual al corte. Casos del mes cuenta las solicitudes recibidas en el período. Pendientes, Alta y Vencidos incluyen también casos de meses anteriores; no representan un indicador de productividad individual.');
 table(['Responsable','Del mes','Pendientes','Alta','Vencidos'],report.owners.map(r=>[r.name,number(r.monthly),number(r.pending),number(r.high),number(r.overdue)]),[44,14,16,12,14]);
 section('07  Casos que requieren atención',`${number(report.attention_count)} casos pendientes requieren revisión: plazo vencido, prioridad alta o falta de primera respuesta. Incluye meses anteriores. Se muestran hasta 100, priorizando vencidos y mayor antigüedad. “Sin primera respuesta” es seguimiento preventivo y no implica por sí solo incumplimiento.`);
 for(const r of report.attention){
  const detail=`${String(r.subject)}\n${String(r.reason)} · ${labels[String(r.priority)]??r.priority} · ${labels[String(r.status)]??r.status}\nResponsable: ${String(r.owner_name)} · Área: ${String(r.area_name)}`;
  doc.font('Body').fontSize(9);const h=doc.heightOfString(detail,{width:width-24,lineGap:3})+45;ensure(h+10);doc.roundedRect(42,y,width,h,5).fill(light);text(r.number,54,y+10,width-24,10,true,teal);text(detail,54,y+31,width-24,9,false,gray);y+=h+10;
 }
 if(!report.attention.length)paragraph('No hay casos que cumplan los criterios de atención al corte.');
 if(report.csat){const c=report.csat;
  section('08  Satisfacci\u00f3n del solicitante (CSAT)','Se toman los casos creados durante el mes y las encuestas enviadas hasta el corte. Cada caso aporta su \u00faltima calificaci\u00f3n registrada, aunque haya sido reabierto. Las encuestas sin respuesta no se cuentan como cero.');
  table(['Indicador','Resultado','C\u00f3mo interpretarlo'],[
   ['CSAT',c.csat==null?'Sin respuestas':number(c.csat)+'%','Porcentaje de casos con nota 4 o 5 entre los casos con calificaci\u00f3n.'],
   ['Calificaci\u00f3n promedio',c.average==null?'Sin respuestas':number(c.average)+' / 5','Promedio de la \u00faltima nota por caso.'],
   ['Participaci\u00f3n',c.response_rate==null?'Sin env\u00edos':number(c.response_rate)+'%',number(c.responses)+' casos con respuesta de '+number(c.invited)+' casos invitados.'],
   ...((c.distribution as Row[]|undefined)??[]).map(row=>['Nota '+number(row.score),number(row.count),'Casos cuya \u00faltima calificaci\u00f3n corresponde a esta nota.'])
  ],[29,17,54]);
 }
 paragraph('Criterios de lectura. El informe conserva una fotografía al generarse. Los envíos manuales no reemplazan el automático. La aceptación SMTP no confirma lectura. Los promedios con muestras pequeñas requieren revisión y no describen por sí solos todos los casos.');
 const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.page.margins.bottom=20;doc.moveTo(42,794).lineTo(553,794).lineWidth(.5).strokeColor('#cbd7e3').stroke();text('GENTIA · Gestión de Calidad · Uso interno',42,802,390,7,false,gray);text(`${i+1} / ${pages.count}`,490,802,63,7,false,gray);}
 doc.end();return output;
}

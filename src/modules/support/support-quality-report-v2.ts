import PDFDocument from 'pdfkit';
import {fileURLToPath} from 'node:url';
import type {QualityReport} from './support-quality-pdf.js';
import {finite,fraction,ratio,threshold,difference,qualityNumber as n,qualityHours as hours,qualityRange,qualityExecutiveRows,type KpiCell,type KpiTone} from './support-quality-kpis.js';

const labels:Record<string,string>={ALTA:'Alta',MEDIA:'Media',BAJA:'Baja',NUEVO:'Nuevo',EN_PROCESO:'En proceso',ESPERANDO_USUARIO:'Esperando al usuario',RESUELTO:'Resuelto',SIN_HISTORIAL:'Estado histórico no verificable'};
const colors={navy:'#0b3270',teal:'#087f75',muted:'#60788d',light:'#f1f6fa',line:'#dce6ef',white:'#ffffff'};
const tones:Record<KpiTone,{fg:string;bg:string}>={green:{fg:'#087558',bg:'#eaf7f0'},yellow:{fg:'#92600c',bg:'#fff5de'},red:{fg:'#a73636',bg:'#fff0ed'},neutral:{fg:'#64788b',bg:'#f0f4f8'}};
const value=(v:unknown)=>finite(v)===null?'Sin datos':n(v);
const date=(v:unknown)=>v?new Intl.DateTimeFormat('es-CR',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Costa_Rica'}).format(new Date(String(v))):'Sin registro verificable';
export async function supportQualityV2Pdf(report:QualityReport):Promise<Buffer>{
 const doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:'Gentia | Calidad de soporte',Author:'GENTIA',Creator:'GENTIA ERP'}});
 const output=new Promise<Buffer>((resolve,reject)=>{const chunks:Buffer[]=[];doc.on('data',(b:Buffer)=>chunks.push(b));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));});
 const font=(weight:string)=>fileURLToPath(new URL(`../../../public/assets/pdfjs-6.5.438/standard_fonts/LiberationSans-${weight}.ttf`,import.meta.url));
 doc.registerFont('Body',font('Regular')).registerFont('Strong',font('Bold'));
 const left=42,width=511,bottom=767;let y=42;
 const month=new Intl.DateTimeFormat('es-CR',{month:'long',year:'numeric',timeZone:'America/Costa_Rica'}).format(new Date(report.month.slice(0,10)+'T12:00:00-06:00'));
 const text=(v:unknown,x:number,top:number,w:number,size=9,bold=false,color:string=colors.navy)=>{doc.font(bold?'Strong':'Body').fontSize(size).fillColor(color).text(String(v??''),x,top,{width:w,lineGap:3});return doc.y-top;};
 const measure=(v:unknown,w:number,size=8,bold=false)=>{doc.font(bold?'Strong':'Body').fontSize(size);return doc.heightOfString(String(v??''),{width:w,lineGap:3});};
 const page=()=>{doc.addPage();y=40;text('GENTIA / GESTIÓN DE CALIDAD',left,y,width,8,true,colors.teal);y+=20;text(`Soporte · ${month}`,left,y,width,12,true);y+=29;};
 const ensure=(h:number)=>{if(y+h>bottom)page();};
 const paragraph=(s:string,size=8.5)=>{const h=measure(s,width,size);ensure(h+12);y+=text(s,left,y,width,size,false,colors.muted)+12;};
 const section=(number:string,title:string,definition:string)=>{ensure(130);text(number,left,y,30,10,true,colors.teal);y+=text(title,left+31,y-2,width-31,16,true)+9;paragraph(definition);};
 const cell=(v:unknown):KpiCell=>v&&typeof v==='object'&&'text'in v?v as KpiCell:{text:String(v??'—')};
 const table=(headers:string[],data:unknown[][],weights:number[],fontSize=8)=>{
  const widths=weights.map(w=>width*w/weights.reduce((a,b)=>a+b,0));
  const header=()=>{const h=Math.max(31,...headers.map((h,i)=>measure(h,widths[i]-14,7.8,true)+17));doc.rect(left,y,width,h).fill(colors.navy);let x=left;headers.forEach((h,i)=>{text(h,x+7,y+8,widths[i]-14,7.8,true,colors.white);x+=widths[i];});y+=h;};
  ensure(80);header();
  if(!data.length)data=[['Sin casos en este grupo',...headers.slice(1).map(()=>'—')]];
  data.forEach((row,index)=>{const cells=row.map(cell),height=Math.max(31,...cells.map((c,i)=>measure(c.text,widths[i]-14,fontSize,c.bold??i===0)+16));
   if(y+height>bottom){page();header();}
   doc.rect(left,y,width,height).fill(index%2?colors.white:colors.light);let x=left;
   cells.forEach((c,i)=>{const tone=c.tone?tones[c.tone]:null;if(tone)doc.rect(x,y,widths[i],height).fill(tone.bg);text(c.text,x+7,y+8,widths[i]-14,fontSize,c.bold??i===0,tone?.fg??colors.navy);x+=widths[i];});
   y+=height;doc.moveTo(left,y).lineTo(left+width,y).strokeColor(colors.line).lineWidth(.4).stroke();
  });y+=17;
 };
 const box=(title:string,body:string,tone:KpiTone='neutral')=>{const h=measure(body,width-30,8.5)+42;ensure(h+12);doc.roundedRect(left,y,width,h,7).fill(tones[tone].bg);text(title,left+15,y+12,width-30,9,true,tones[tone].fg);text(body,left+15,y+30,width-30,8.5,false,colors.muted);y+=h+12;};
 const s=report.summary,b=report.backlog,p=report.comparison,flow=report.flow??{},targets=report.targets??{};
 doc.roundedRect(left,y,width,108,10).fill(colors.navy);doc.rect(left,y,width,4).fill(colors.teal);text('GENTIA',left+20,y+18,150,18,true,colors.white);text('INFORME MENSUAL DE SOPORTE',left+218,y+23,273,8,true,'#a7e7da');text('Calidad de atención',left+20,y+47,width-40,26,true,colors.white);text(month.charAt(0).toUpperCase()+month.slice(1),left+20,y+81,width-40,11,false,'#d5e7f6');y+=124;
 if(report.example)paragraph('VISTA PREVIA · DATOS ILUSTRATIVOS');
 paragraph(`Corte: ${date(report.cutoff)} · Hora de Costa Rica. Comparación: ${date(p?.cutoff)}. ${report.comparison_rule??'Cortes equivalentes por día y hora local.'}`);
 const sla=ratio(s.resolution_on_time,s.resolution_count),slaTone=threshold(sla,targets.sla_green??90,targets.sla_yellow??80);
 const cardWidth=(width-27)/4;
 const cards=[{title:'CASOS DEL MES',metric:value(s.total),note:'Creados desde el día 1 hasta el corte.',tone:'neutral' as KpiTone},
  {title:'PENDIENTES DEL MES',metric:value(s.pending),note:'De la cohorte mensual; abiertos al corte.',tone:'neutral' as KpiTone},
  {title:'RESOLUCIÓN EN PLAZO',metric:sla===null?'Sin muestra':n(sla)+' %',note:`${value(s.resolution_on_time)} de ${value(s.resolution_count)} evaluables. ${slaTone.text}.`,tone:slaTone.tone!},
  {title:'PENDIENTES ACUMULADOS',metric:value(b.pending),note:'Incluye casos de meses anteriores.',tone:'neutral' as KpiTone}];
 ensure(114);cards.forEach((c,i)=>{const x=left+i*(cardWidth+9);doc.roundedRect(x,y,cardWidth,104,7).fill(tones[c.tone].bg);text(c.title,x+11,y+12,cardWidth-22,7,true,tones[c.tone].fg);text(c.metric,x+11,y+39,cardWidth-22,19,true,tones[c.tone].fg);text(c.note,x+11,y+69,cardWidth-22,7.3,false,colors.muted);});y+=122;
 if(Number(s.total)>0&&Number(s.total)<5)paragraph(`Muestra mensual pequeña: ${n(s.total)} ${Number(s.total)===1?'caso':'casos'}. Un caso equivale al ${n(100/Number(s.total))} % del volumen mensual; cada KPI utiliza su propio denominador.`);

 section('01','Lectura ejecutiva','Respuesta, resolución y reapertura usan la cohorte creada en el mes. Cierre incluye cualquier mes de origen. Los porcentajes muestran cantidad y muestra. La variación usa puntos porcentuales (p. p.) para tasas, horas para tiempos y casos para volúmenes. Sin muestra se presenta en gris.');
 table(['Indicador / alcance','Mes actual','Mes anterior','Variación','Meta','Estado'],qualityExecutiveRows(report),[25,18,18,12,11,16],7.5);
 box('Movimiento del pendiente acumulado',`${value(flow.initial_pending)} pendientes iniciales + ${value(flow.created)} casos nuevos + ${value(flow.reopening_events)} ${Number(flow.reopening_events)===1?'reapertura':'reaperturas'} - ${value(flow.resolution_events)} ${Number(flow.resolution_events)===1?'resoluci\u00f3n':'resoluciones'} = ${value(flow.final_pending)} pendientes finales. Variación real del pendiente: ${finite(flow.change)!==null&&Number(flow.change)>0?'+':''}${value(flow.change)} casos. Las reaperturas y resoluciones son eventos; un mismo caso puede tener varios.`);
 if(Number(flow.reconciliation_difference)!==0&&finite(flow.reconciliation_difference)!==null)box('Historial pendiente de conciliación',`La ecuación presenta una diferencia de ${n(flow.reconciliation_difference)} casos. Consulte los registros históricos incompletos antes de interpretar el movimiento como un balance exacto.`,'yellow');
 if(Number(s.incomplete_history)>0||Number(b.unknown_state)>0||Number(p?.summary.incomplete_history)>0||Number(p?.backlog.unknown_state)>0)box('Cobertura de la información',`${value(s.incomplete_history)} casos de la cohorte tienen historial de estados incompleto. ${value(s.legacy_timing_count??0)} utilizan el SLA conservado para sus tiempos. ${value(b.unknown_state??0)} casos acumulados carecen de un estado histórico verificable. En el mes anterior, ${value(p?.summary.incomplete_history??0)} casos de la cohorte tienen historial incompleto y ${value(p?.backlog.unknown_state??0)} estados acumulados no son verificables. Los indicadores de reapertura, espera y primer contacto utilizan únicamente historias completas.`,'yellow');
 paragraph('Lectura del semáforo: Verde = meta cumplida; Amarillo = atención; Rojo = revisión prioritaria. La tasa de cierre puede superar 100 %. En cumplimiento y cierre, aumentar es favorable; en reaperturas, vencidos y antigüedad, disminuir es favorable. El movimiento real del pendiente incorpora también las reaperturas.');

 section('02','Casos por área','Cohorte mensual. Pendientes cuenta los que seguían abiertos al corte. La participación usa los casos creados en el mes.');
 table(['Área','Casos','Pendientes','Participación'],report.areas.map(r=>[r.name,value(r.total),value(r.pending),fraction(r.total,s.total)]),[45,13,17,25]);
 section('03','Casos por categoría','Cohorte mensual agrupada por motivo de la solicitud. Los nombres corresponden al catálogo y se conservan las asociaciones de cada caso.');
 table(['Categoría','Casos','Pendientes'],report.categories.map(r=>[r.name,value(r.total),value(r.pending)]),[62,18,20]);
 section('04','Casos ingresados por persona','Solicitantes de los casos creados en el mes. La participación utiliza el volumen mensual como base.');
 table(['Persona solicitante','Casos ingresados','Participación'],(report.requesters??[]).map(r=>[r.name,value(r.total),fraction(r.total,s.total)]),[50,22,28]);

 section('05','Prioridad y tiempos','Los plazos son los conservados por los casos. Un rango indica que existen distintos compromisos dentro de una misma prioridad. Los tiempos son laborales; la resolución descuenta las pausas y mide el último ciclo.');
 table(['Prioridad','Casos','Pendientes','SLA respuesta','SLA resolución'],report.priorities.map(r=>[labels[String(r.priority)]??r.priority,value(r.total),value(r.pending),qualityRange(r,'response_sla_min','response_sla_max'),qualityRange(r,'resolution_sla_min','resolution_sla_max')]),[16,12,15,28,29]);
 table(['Prioridad','Respuesta media / mediana','Resolución media / mediana','Resolución en plazo'],report.priorities.map(r=>[labels[String(r.priority)]??r.priority,`${hours(r.average_response_hours)} / ${hours(r.median_response_hours)}\nN = ${value(r.response_count)}`,`${hours(r.average_resolution_hours)} / ${hours(r.median_resolution_hours)}\nN = ${value(r.resolution_count)}`,fraction(r.resolution_on_time,r.resolution_count)]),[16,28,28,28]);
 paragraph('Media es el promedio; mediana es el valor central y, con una muestra par, el promedio de los dos centrales. Los casos sin medición no se cuentan como cero.');
 section('06','Carga por responsable','Cartera asignada al corte, reconstruida con el historial de reasignaciones. Del mes y resueltos en plazo usan la cohorte mensual. Pendientes, Alta y Vencidos son acumulados.');
 table(['Responsable','Del mes','Pendientes','Alta','Vencidos','Resueltos en plazo'],report.owners.map(r=>[r.name,value(r.monthly),value(r.pending),value(r.high),value(r.overdue),fraction(r.resolution_on_time,r.resolution_count)]),[34,11,13,9,11,22]);
 section('07','Casos que requieren atención',`Pendientes que requieren revisi\u00f3n: ${value(report.attention_count)}. Criterios: plazo vencido, prioridad alta o falta de primera respuesta. Se muestran hasta 100 casos priorizados. La falta de respuesta es una señal preventiva; el incumplimiento depende del SLA.`);
 for(const r of report.attention){const title=`${String(r.number)} · ${String(r.subject)}`,body=`${String(r.reason)} · Prioridad ${labels[String(r.priority)]??r.priority}\nResponsable: ${String(r.owner_name)} · Área: ${String(r.area_name)}`;const h=measure(title,width-28,9,true)+measure(body,width-28,8)+29;ensure(h+10);doc.roundedRect(left,y,width,h,7).fill(colors.light);let h1=text(title,left+14,y+12,width-28,9,true);text(body,left+14,y+18+h1,width-28,8,false,colors.muted);y+=h+10;}
 if(!report.attention.length){paragraph('No hay casos que cumplan los criterios de atención al corte.');paragraph(`Último incumplimiento de SLA registrado: ${date(report.last_breach_at)}${report.last_breach_case?' · '+report.last_breach_case:''}.`);}

 ensure(300);
 section('08','Antigüedad de pendientes','Acumulado de casos abiertos al corte, incluidos meses anteriores y los que esperan al usuario. Se cuentan las fechas laborales posteriores a la creación hasta la fecha de corte con el calendario de cada caso; se excluyen fines de semana y feriados configurados.');
 const aging=report.aging??[],max=Math.max(1,...aging.map(r=>Number(r.count??0)));
 ensure(aging.length*39+15);for(const r of aging){text(r.label,left,y,175,8.5,true);doc.roundedRect(left+179,y+1,260,12,3).fill('#e7eff5');const w=260*Number(r.count??0)/max;if(w>0)doc.roundedRect(left+179,y+1,Math.max(w,3),12,3).fill(String(r.label).startsWith('Más')?'#bd7141':colors.teal);text(value(r.count),left+449,y-1,62,10,true);y+=39;}
 table(['Rango de antigüedad','Casos','Participación en pendientes'],aging.map(r=>[r.label,value(r.count),fraction(r.count,b.pending)]),[44,16,40]);

 section('09','Calidad del cierre','Cada caso cuenta una vez en reaperturas. Primer contacto exige una respuesta humana del equipo distinta del solicitante, resolver en esa primera respuesta, sin espera del usuario ni reaperturas hasta el corte. La proporción de espera describe el estado del caso y requiere interpretar su contexto.');
 const ps=p?.summary??{};
 table(['Indicador','Mes actual','Mes anterior','Variación'],[
  ['Tasa de reapertura',fraction(s.reopened_count,s.ever_resolved_count),p?fraction(ps.reopened_count,ps.ever_resolved_count):'Sin referencia',difference(ratio(s.reopened_count,s.ever_resolved_count),ratio(ps.reopened_count,ps.ever_resolved_count),'p. p.')],
  ['Resolución en primer contacto',fraction(s.first_contact_resolved,s.first_contact_count),p?fraction(ps.first_contact_resolved,ps.first_contact_count):'Sin referencia',difference(ratio(s.first_contact_resolved,s.first_contact_count),ratio(ps.first_contact_resolved,ps.first_contact_count),'p. p.')],
  ['Tiempo en espera del usuario',`${hours(s.wait_hours)} de ${hours(s.elapsed_hours)}\n${finite(s.wait_percent)===null?'Sin muestra':n(s.wait_percent)+' %'} · N = ${value(s.wait_count)}`,p?`${hours(ps.wait_hours)} de ${hours(ps.elapsed_hours)}\n${finite(ps.wait_percent)===null?'Sin muestra':n(ps.wait_percent)+' %'}`:'Sin referencia',difference(s.wait_percent,ps.wait_percent,'p. p.')]
 ],[30,26,26,18]);
 paragraph('La espera se calcula como suma de horas laborales en espera / suma de horas laborales transcurridas de los casos con historial completo. Incluye la espera en el denominador y excluye los intervalos en que el caso ya estaba resuelto.');
 const c=report.csat??{},pc=p?.csat??{},csatGoal=finite(targets.csat_green);
 table(['Satisfacción del solicitante','Mes actual','Mes anterior','Variación / meta'],[
  ['CSAT · notas 4 o 5',fraction(c.satisfied,c.responses),p?fraction(pc.satisfied,pc.responses):'Sin referencia',`${difference(ratio(c.satisfied,c.responses),ratio(pc.satisfied,pc.responses),'p. p.')}\n${csatGoal===null?'Meta por definir':`Meta ≥ ${n(csatGoal)} %`}`],
  ['Calificación promedio',finite(c.average)===null?'Sin respuestas':n(c.average)+' / 5',finite(pc.average)===null?'Sin referencia':n(pc.average)+' / 5',difference(c.average,pc.average,'puntos')],
  ['Participación en encuestas',fraction(c.responses,c.invited),p?fraction(pc.responses,pc.invited):'Sin referencia',difference(ratio(c.responses,c.invited),ratio(pc.responses,pc.invited),'p. p.')]
 ],[30,26,26,18]);
 if(csatGoal!==null){const status=threshold(ratio(c.satisfied,c.responses),csatGoal,targets.csat_yellow);box('Estado del CSAT',`${status.text}. Meta ≥ ${n(csatGoal)} %.${Number(c.responses)>0&&Number(c.responses)<5?' Muestra pequeña.':''}`,status.tone);}
 paragraph('CSAT usa la última calificación registrada por caso hasta el corte. Participación compara casos con respuesta contra casos invitados, sin duplicar reaperturas. Las encuestas sin respuesta se excluyen del promedio y del porcentaje de satisfacción.');
 paragraph('Criterios del informe. La comparación se reconstruye desde el historial al corte equivalente; cada envío conserva su fotografía. El cierre automático se genera el último día a las 20:00 de Costa Rica y excluye movimientos posteriores. Las metas aplicadas quedan conservadas en este documento.');
 const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.page.margins.bottom=20;doc.moveTo(left,794).lineTo(left+width,794).lineWidth(.5).strokeColor(colors.line).stroke();text('GENTIA · Gestión de Calidad · Uso interno',left,803,400,7,false,colors.muted);text(`${i+1} / ${pages.count}`,496,803,57,7,true,colors.muted);}
 doc.end();return output;
}

import type {QualityReport} from './support-quality-pdf.js';
export type KpiTone='green'|'yellow'|'red'|'neutral';
export type KpiCell={text:string;tone?:KpiTone;bold?:boolean};
type Data=Record<string,unknown>;
export const qualityNumber=(v:unknown)=>Number(v).toLocaleString('es-CR',{maximumFractionDigits:2});
export const finite=(v:unknown):number|null=>v===null||v===undefined||!Number.isFinite(Number(v))?null:Number(v);
export const qualityHours=(v:unknown)=>finite(v)===null?'Sin datos':qualityNumber(v)+' h';
export function ratio(n:unknown,d:unknown){const a=finite(n),b=finite(d);return a===null||b===null||b===0?null:100*a/b;}
export function fraction(n:unknown,d:unknown,closure=false){const p=ratio(n,d);if(p===null)return closure&&finite(n)!==null?`${qualityNumber(n)} cierres / ${qualityNumber(d??0)} ingresos\nSin tasa`:'Sin muestra';return`${qualityNumber(n)} ${closure?(Number(n)===1?'cierre /':'cierres /'):'de'} ${qualityNumber(d)}${closure?(Number(d)===1?' ingreso':' ingresos'):''}\n${qualityNumber(p)} %${Number(d)<5?' · muestra pequeña':''}`;}
export function threshold(value:unknown,green:unknown,yellow:unknown,lowerCount=false):KpiCell{
 const n=finite(value),g=finite(green),y=finite(yellow);if(n===null)return{text:'Sin muestra',tone:'neutral'};
 if(g===null||y===null)return{text:'Informativo',tone:'neutral'};
 const tone:KpiTone=lowerCount?(n===0?'green':n>=y?'red':'yellow'):(n>=g?'green':n>=y?'yellow':'red');
 return{text:({green:'Verde',yellow:'Amarillo',red:'Rojo',neutral:'Informativo'})[tone],tone,bold:true};
}
export function difference(current:unknown,previous:unknown,unit:string){const a=finite(current),b=finite(previous);if(a===null||b===null)return'Sin referencia';const d=a-b;return`${d>0?'+':''}${qualityNumber(d)} ${unit}`;}
export function qualityExecutiveRows(r:QualityReport):KpiCell[][]{
 const p=r.comparison,t=r.targets??{},s=r.summary,b=r.backlog,ps=p?.summary??{},pb=p?.backlog??{};
 const percentRow=(label:string,definition:string,n:unknown,d:unknown,pn:unknown,pd:unknown,g:unknown,y:unknown,closure=false):KpiCell[]=>[
  {text:label+'\n'+definition,bold:true},{text:fraction(n,d,closure)},{text:p?fraction(pn,pd,closure):'Sin referencia'},
  {text:difference(ratio(n,d),ratio(pn,pd),'p. p.')},{text:finite(g)===null?'Por definir':'≥ '+qualityNumber(g)+' %'},threshold(ratio(n,d),g,y)
 ];
 const countRow=(label:string,definition:string,n:unknown,pn:unknown,red:unknown):KpiCell[]=>[
  {text:label+'\n'+definition,bold:true},{text:finite(n)===null?'Sin datos':qualityNumber(n)+(Number(n)===1?' caso':' casos')},{text:finite(pn)===null?'Sin referencia':qualityNumber(pn)+(Number(pn)===1?' caso':' casos')},
  {text:difference(n,pn,'casos')},{text:'0 casos'},threshold(n,0,red,true)
 ];
 const timeRow=(label:string,key:string,countKey:string):KpiCell[]=>[
  {text:label+'\nMedia y mediana en horas laborales.',bold:true},{text:qualityHours(s[key])+' / '+qualityHours(s[key.replace('average_','median_')])+'\nN = '+qualityNumber(s[countKey]??0)},
  {text:p?qualityHours(ps[key])+' / '+qualityHours(ps[key.replace('average_','median_')]):'Sin referencia'},{text:'Media: '+difference(s[key],ps[key],'h')+'\nMediana: '+difference(s[key.replace('average_','median_')],ps[key.replace('average_','median_')],'h')},{text:'Informativo'},{text:'Informativo',tone:'neutral'}
 ];
 const unanswered:KpiCell[]=[{text:'Sin primera respuesta\nCasos de la cohorte sin respuesta al corte.',bold:true},{text:finite(s.unanswered)===null?'Sin datos':qualityNumber(s.unanswered)+(Number(s.unanswered)===1?' caso':' casos')},{text:finite(ps.unanswered)===null?'Sin referencia':qualityNumber(ps.unanswered)+(Number(ps.unanswered)===1?' caso':' casos')},{text:difference(s.unanswered,ps.unanswered,'casos')},{text:'Seguimiento'},{text:'Informativo',tone:'neutral'}];
 const reopen=percentRow('Tasa de reapertura','Casos reabiertos / casos que tuvieron resolución.',s.reopened_count,s.ever_resolved_count,ps.reopened_count,ps.ever_resolved_count,null,null);
 reopen[4]={text:'0 reaperturas'};reopen[5]=finite(s.ever_resolved_count)===null||Number(s.ever_resolved_count)===0?{text:'Sin muestra',tone:'neutral'}:threshold(s.reopened_count,0,t.reopen_red??2,true);
 return[
  percentRow('Primera respuesta en plazo','Primeras respuestas dentro de su SLA.',s.response_on_time,s.response_count,ps.response_on_time,ps.response_count,t.sla_green??90,t.sla_yellow??80),
  percentRow('Resolución en plazo','Último ciclo de los resueltos de la cohorte.',s.resolution_on_time,s.resolution_count,ps.resolution_on_time,ps.resolution_count,t.sla_green??90,t.sla_yellow??80),
  percentRow('Tasa de cierre del mes','Casos cerrados, de cualquier origen / ingresos del mes.',r.flow?.closed_cases,s.total,p?.flow?.closed_cases,ps.total,t.closure_green??100,t.closure_yellow??80,true),
  reopen,countRow('Vencidos acumulados','Pendientes con SLA vencido; excluye espera.',b.overdue,pb.overdue,t.overdue_red??3),
  countRow('Pendientes de más de 10 días','Antigüedad laboral; incluye meses anteriores.',b.older_than_ten,pb.older_than_ten,t.aging_red??2),
  unanswered,timeRow('Primera respuesta: tiempos','average_response_hours','response_count'),timeRow('Resolución: tiempos','average_resolution_hours','resolution_count')
 ];
}
export function qualityRange(row:Data,min:string,max:string){const a=finite(row[min]),b=finite(row[max]);return a===null||b===null?'Sin muestra':a===b?qualityNumber(a)+' h':qualityNumber(a)+' a '+qualityNumber(b)+' h';}

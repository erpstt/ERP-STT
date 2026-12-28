import {supportDateLabel, supportText, supportLocale, supportAttributes, supportLabel, bindSupportText} from './support-i18n.js?v=20261228-support-i18n';
const $=id=>document.getElementById(id);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=value=>new Intl.NumberFormat(supportLocale(),{maximumFractionDigits:1}).format(Number(value||0));
const percent=value=>value===null||value===undefined?'—':`${number(value)}%`;
const hours=value=>value===null||value===undefined?'—':`${number(value)} h`;
const stateNames={NUEVO:'Nuevos',EN_PROCESO:'En proceso',ESPERANDO_USUARIO:'Esperando al solicitante',RESUELTO:'Resueltos'};
const priorityNames={ALTA:'Alta',MEDIA:'Media',BAJA:'Baja'};
const colors=['#2463af','#10a78b','#e3a044','#9aabc1'];
const stateColors={NUEVO:'#3678c5',EN_PROCESO:'#825dc7',ESPERANDO_USUARIO:'#dba03a',RESUELTO:'#08a88b'};
const shortDate=value=>new Intl.DateTimeFormat(supportLocale(),{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'));
function isoToday(timeZone){const parts=new Intl.DateTimeFormat('en',{year:'numeric',month:'2-digit',day:'2-digit',timeZone}).formatToParts(new Date());const get=type=>parts.find(p=>p.type===type).value;return`${get('year')}-${get('month')}-${get('day')}`;}
function minusDays(value,days){const date=new Date(value+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-days);return date.toISOString().slice(0,10);}
const icons={total:'M4 5h16v15H4z M8 2v6 M16 2v6 M4 10h16',resolved:'M5 12l4 4L19 6',pending:'M12 8v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',overdue:'M12 8v5 M12 16v1 M12 3L2 21h20z',time:'M12 8v5l4 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',target:'M20 12a8 8 0 1 1-8-8 M12 12l9-9 M16 3h5v5'};
function icon(kind){return`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[kind]}"></path></svg>`;}
function kpi(label,value,note,tone,kind){return`<article class="dashboard-kpi ${tone}"><div class="kpi-top"><span>${supportLabel(label)}</span><span class="kpi-icon">${icon(kind)}</span></div><strong>${escape(value)}</strong><p>${supportLabel(note)}</p></article>`;}
export class SupportDashboard{
 constructor({api,run,onOpenCase}){
  this.api=api;this.run=run;this.onOpenCase=onOpenCase;this.timezone='America/Costa_Rica';this.initialized=false;this.data=null;this.expanded={};
  $('dashboardFilters').onsubmit=e=>{e.preventDefault();void this.run(()=>this.load());};
  $('dashPeriod').onchange=()=>this.setPeriod($('dashPeriod').value);
  $('dashboardFilters').addEventListener('change',()=>{if(this.data)bindSupportText($('dashScope'),'Filtros modificados. Pulse Aplicar filtros para actualizar los indicadores.');});
  for(const id of['dashFrom','dashTo'])$(id).onchange=()=>{$('dashPeriod').value='custom';};
  $('dashReset').onclick=()=>{for(const id of['dashCompany','dashArea','dashCategory','dashOwner','dashPriority'])$(id).value='';$('dashPeriod').value='30';this.setPeriod('30');void this.run(()=>this.load());};
  $('dashboardContent').onclick=e=>{
   const item=e.target.closest('[data-dash-filter]');
   if(item){$(({area_id:'dashArea',category_id:'dashCategory',assignee_id:'dashOwner'})[item.dataset.dashFilter]).value=item.dataset.id;document.querySelector('#dashboardFilters .dashboard-more')?.setAttribute('open','');void this.run(()=>this.load());return;}
   const expand=e.target.closest('[data-dash-expand]');if(expand){this.expanded[expand.dataset.dashExpand]=!this.expanded[expand.dataset.dashExpand];this.renderBreakdowns();return;}
   const detail=e.target.closest('[data-open-case]');if(detail)this.onOpenCase(detail.dataset.openCase);
  };
 }
 setTimezone(timezone){this.timezone=timezone;if(!this.initialized){this.setPeriod('30');this.initialized=true;}}
 setPeriod(preset){const today=isoToday(this.timezone);if(preset==='custom')return;$('dashTo').value=preset==='all'?'':today;$('dashFrom').value=preset==='all'?'':preset==='year'?today.slice(0,4)+'-01-01':minusDays(today,Number(preset)-1);}
 payload(){return{date_from:$('dashFrom').value||null,date_to:$('dashTo').value||null,subsidiary_id:$('dashCompany').value||null,area_id:$('dashArea').value||null,category_id:$('dashCategory').value||null,assignee_id:$('dashOwner').value||null,priority:$('dashPriority').value||null};}
 async load(){
  bindSupportText($('dashboardError'),'');$('dashboardContent').hidden=true;$('dashLoading').hidden=false;$('dashboardView').setAttribute('aria-busy','true');
  const controls=[...document.querySelectorAll('#dashboardFilters input,#dashboardFilters select')].map(control=>[control,control.disabled]);for(const[control]of controls)control.disabled=true;
  try{
   const payload=this.payload();if(payload.date_from&&payload.date_to&&payload.date_from>payload.date_to)throw Error('La fecha inicial debe ser anterior o igual a la final.');
   const data=await this.api('dashboard',payload);this.data=data;this.applied=payload;this.expanded={};this.render();$('dashboardContent').hidden=false;
  }catch(e){bindSupportText($('dashboardError'),e.message);}
  finally{$('dashLoading').hidden=true;$('dashboardView').removeAttribute('aria-busy');for(const[control,disabled]of controls)control.disabled=disabled;}
 }
 render(){
  const d=this.data,s=d.summary;
  for(const[id,key,all]of[['dashCompany','subsidiaries','Todas las sociedades'],['dashArea','areas','Todas las áreas'],['dashCategory','categories','Todas las categorías'],['dashOwner','assignees','Todos los responsables']]){
   const selected=$(id).value;$(id).innerHTML=`<option value=""${supportAttributes(all)}>${escape(supportText(all))}</option>`+(d.options[key]||[]).map(o=>`<option value="${escape(o.id)}">${escape(o.name)}${o.active===false?' ('+escape(supportText('Inactivo'))+')':''}</option>`).join('');$(id).value=selected;
  }
  const scope=[`${d.meta.date_from?shortDate(d.meta.date_from):'Todo el historial'} — ${shortDate(d.meta.date_to)}`];
  for(const id of['dashCompany','dashArea','dashCategory','dashOwner','dashPriority'])if($(id).value)scope.push($(id).selectedOptions[0].textContent);
  bindSupportText($('dashScope'),`${scope.join(' · ')}. Casos por fecha de creación; estados actuales.`);
  bindSupportText($('dashUpdated'),`Actualizado ${new Intl.DateTimeFormat(supportLocale(),{dateStyle:'short',timeStyle:'short',timeZone:d.meta.timezone}).format(new Date(d.meta.as_of))}`);
  $('dashEmpty').hidden=Number(s.total)!==0;
  $('dashKpis').innerHTML=[
   kpi('Casos recibidos',number(s.total),'Total del período y filtros aplicados','tone-blue','total'),
   kpi('Resueltos',number(s.resolved),s.total?`${percent(s.resolution_rate)} del total consultado`:'Sin casos en el período','tone-teal','resolved'),
   kpi('Pendientes',number(s.pending),`${number(s.new)} nuevos · ${number(s.in_progress)} en proceso · ${number(s.waiting)} en espera`,'tone-amber','pending'),
   kpi('Con plazo vencido',number(s.overdue),'Excluye casos resueltos y en espera','tone-red','overdue'),
   kpi('Primera respuesta promedio',hours(s.average_response_hours),`${number(s.response_count)} casos con respuesta · horas laborales`,'tone-neutral','time'),
   kpi('Resolución promedio',hours(s.average_resolution_hours),'Horas laborales en casos resueltos, sin esperas','tone-neutral','time'),
   kpi('Primera respuesta en plazo',percent(s.response_compliance),`${number(s.response_on_time)} de ${number(s.response_count)} respuestas registradas`,'tone-neutral','target'),
   kpi('Resolución en plazo',percent(s.resolution_compliance),`${number(s.resolution_on_time)} de ${number(s.resolution_count)} casos resueltos`,'tone-neutral','target')
  ].join('');
  if(d.csat){const c=d.csat;$('dashKpis').insertAdjacentHTML('beforeend',[
   kpi('Satisfacción CSAT',percent(c.csat),`${number(c.satisfied)} de ${number(c.responses)} casos con nota 4 o 5`,'tone-teal','target'),
   kpi('Calificación promedio',c.average==null?'—':Number(c.average).toLocaleString(supportLocale(),{maximumFractionDigits:2})+' / 5','Última calificación por caso, sin duplicar reaperturas','tone-neutral','resolved'),
   kpi('Participación en encuestas',percent(c.response_rate),`${number(c.responses)} casos con respuesta de ${number(c.invited)} invitados`,'tone-neutral','total')
  ].join(''));}
  this.renderTrend();this.renderStates();this.renderBreakdowns();this.renderWorkload();this.renderAttention();
  $('dashAging').innerHTML=d.aging.map((a,i)=>this.staticBar(a.label,a.total,Math.max(1,...d.aging.map(x=>Number(x.total))),colors[i%4])).join('');
  $('dashPriorities').innerHTML=d.priorities.map(p=>`<div class="priority-block"><div><strong><span class="priority-dot ${p.code}"></span>${supportLabel(priorityNames[p.code])}</strong><span>${number(p.total)} <span data-i18n="support.text69">casos</span></span></div><div class="priority-track" role="img" aria-label="${priorityNames[p.code]}: ${number(p.pending)} pendientes y ${number(p.resolved)} resueltos"><span class="priority-pending" style="width:${p.total?100*p.pending/p.total:0}%"></span><span class="priority-resolved" style="width:${p.total?100*p.resolved/p.total:0}%"></span></div><p>${number(p.pending)} <span data-i18n="support.text70">pendientes</span> <span>${number(p.resolved)} <span data-i18n="support.text71">resueltos</span></span></p></div>`).join('');
 }
 staticBar(label,total,max,color){return`<div class="static-bar"><div><span>${supportLabel(label)}</span><strong>${number(total)}</strong></div><div class="bar-track"><span style="width:${Math.max(0,Math.min(100,100*total/max))}%;background:${color}"></span></div></div>`;}
 renderBreakdowns(){
  if(!this.data)return;
  for(const[id,key,filter]of[['dashAreas','areas','area_id'],['dashCategories','categories','category_id']]){
   const data=this.data[key],max=Math.max(1,...data.map(x=>Number(x.total))),total=Number(this.data.summary.total);
   $(id).innerHTML=data.length?(this.expanded[key]?data:data.slice(0,6)).map(row=>`<button class="breakdown-row" data-dash-filter="${filter}" data-id="${escape(row.id)}" title="Filtrar por ${escape(row.name)}"><div><span>${escape(row.name)}</span><strong>${number(row.total)} <small>${percent(total?100*row.total/total:null)}</small></strong></div><div class="bar-track"><span style="width:${100*row.total/max}%"></span></div><small>${number(row.pending)} <span data-i18n="support.text70">pendientes</span>${row.overdue?` · ${number(row.overdue)} vencidos`:''}</small></button>`).join('')+(data.length>6?`<button class="chart-expand" data-dash-expand="${key}">${supportLabel(this.expanded[key]?'Mostrar menos':`Ver todos (${data.length})`)}</button>`:''):"<div class=\"chart-empty\"><span data-i18n=\"support.text75\">Sin casos para esta selección.</span></div>";
  }
 }
 renderTrend(){
  const{series,meta}=this.data,max=Math.max(1,...series.map(x=>Number(x.total))),scale=Math.max(1,Math.ceil(max/4)),top=scale*4;
  const w=760,h=210,left=Math.max(38,number(top).length*7+12),right=16,bottom=38,plotW=w-left-right,plotH=h-bottom-20;
  const x=i=>left+(series.length>1?i*plotW/(series.length-1):plotW/2),y=value=>20+plotH-(Number(value)/top)*plotH;
  const points=series.map((s,i)=>`${x(i)},${y(s.total)}`).join(' '),line=series.map((s,i)=>`${i?'L':'M'}${x(i)},${y(s.total)}`).join(' ');
  const title=s=>`${shortDate(String(s.bucket).slice(0,10))}: ${number(s.total)} casos`;
  const stride=Math.max(1,Math.ceil(series.length/7));
  $('dashTrendRange').innerHTML=`${supportDateLabel(meta.chart_from+'T12:00:00Z','UTC',{day:'numeric',month:'short',year:'numeric'})} — ${supportDateLabel(meta.chart_to+'T12:00:00Z','UTC',{day:'numeric',month:'short',year:'numeric'})} · ${supportLabel(meta.grain==='day'?'Por día':meta.grain==='week'?'Por semana':'Por mes')}`;
  bindSupportText($('dashTrendTotal'),`${number(series.reduce((a,s)=>a+Number(s.total),0))} casos en la serie`);
  $('dashTrend').innerHTML=series.length?`<svg class="trend-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Casos creados por período. Los valores detallados están en Ver datos del gráfico."><defs><linearGradient id="dashTrendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3c83cc" stop-opacity=".23"/><stop offset="100%" stop-color="#3c83cc" stop-opacity=".02"/></linearGradient></defs>${[0,1,2,3,4].map(t=>`<line x1="${left}" x2="${w-right}" y1="${y(t*scale)}" y2="${y(t*scale)}" stroke="#e6edf5" stroke-dasharray="3 4"/><text x="${left-10}" y="${y(t*scale)+4}" text-anchor="end">${number(t*scale)}</text>`).join('')}<path d="${line} L${x(series.length-1)},${y(0)} L${x(0)},${y(0)} Z" fill="url(#dashTrendFill)"/><polyline points="${points}" fill="none" stroke="#2e73bb" stroke-width="3" stroke-linejoin="round"/>${series.map((s,i)=>`<circle cx="${x(i)}" cy="${y(s.total)}" r="4" fill="white" stroke="#2e73bb" stroke-width="2"><title>${escape(title(s))}</title></circle>${i%stride===0||i===series.length-1?`<text x="${Math.min(w-35,Math.max(40,x(i)))}" y="${h-10}" text-anchor="middle">${escape(new Intl.DateTimeFormat(supportLocale(),meta.grain==='month'?{month:'short',year:'2-digit',timeZone:'UTC'}:{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(String(s.bucket).slice(0,10)+'T12:00:00Z')))}</text>`:''}`).join('')}</svg>`:"<div class=\"chart-empty\"><span data-i18n=\"support.text81\">Sin datos de ingresos para este período.</span></div>";
  $('dashTrendData').innerHTML=`<table><thead><tr><th><span data-i18n="support.text82">Inicio del período</span></th><th><span data-i18n="support.text83">Casos creados</span></th></tr></thead><tbody>${series.map(s=>`<tr><td>${escape(shortDate(String(s.bucket).slice(0,10)))}</td><td>${number(s.total)}</td></tr>`).join('')}</tbody></table>`;
 }
 renderStates(){
  const states=this.data.states,total=Number(this.data.summary.total);let cumulative=0;
  const gradient=total?states.map(s=>{const start=cumulative;cumulative+=100*Number(s.total)/total;return`${stateColors[s.code]} ${start}% ${cumulative}%`;}).join(', '):'#e8eef5 0% 100%';
  $('dashStates').innerHTML=`<div class="state-donut" style="background:conic-gradient(${gradient})" role="img" aria-label="${states.map(s=>`${stateNames[s.code]}: ${number(s.total)}`).join(', ')}"><div><strong>${number(total)}</strong><span><span data-i18n="support.text69">casos</span></span></div></div><div class="state-legend">${states.map(s=>`<div><span><i style="background:${stateColors[s.code]}"></i>${supportLabel(stateNames[s.code])}</span><strong>${number(s.total)}<small>${percent(total?100*s.total/total:null)}</small></strong></div>`).join('')}</div>`;
 }
 renderWorkload(){
  $('dashWorkload').innerHTML=this.data.assignees.map(a=>`<tr><td><button class="owner-link" data-dash-filter="assignee_id" data-id="${escape(a.id)}">${escape(a.name)}</button><small>${escape(a.email)}</small></td><td>${number(a.total)}</td><td><span class="count-pill amber">${number(a.pending)}</span></td><td><span class="count-pill ${a.overdue?'red':'muted'}">${number(a.overdue)}</span></td><td><span class="count-pill teal">${number(a.resolved)}</span></td></tr>`).join('')||"<tr><td colspan=\"5\" class=\"empty\"><span data-i18n=\"support.text84\">Sin asignaciones para estos filtros.</span></td></tr>";
 }
 renderAttention(){
  $('dashAttention').innerHTML=this.data.attention.map(c=>`<article class="attention-case"><div class="attention-mark ${c.overdue?'late':c.priority==='ALTA'?'high':''}"></div><div><strong>${escape(c.number)} <span>${supportLabel(c.overdue?'Plazo vencido':c.priority==='ALTA'?'Prioridad alta':'Pendiente')}</span></strong><p>${escape(c.subject)}</p><small>${escape(c.subsidiary_name)} · ${escape(c.assignee_email)}</small></div><button class="outline" data-open-case="${escape(c.id)}"><span data-i18n="support.text85">Ver caso →</span></button></article>`).join('')||"<div class=\"chart-empty\"><span data-i18n=\"support.text89\">No hay casos pendientes con estos filtros.</span></div>";
 }
}

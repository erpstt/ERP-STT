import {escapeHtml as esc} from './html-safety.js?v=20261101-a03-1';
const money=n=>Number(n||0).toLocaleString('es-CR',{minimumFractionDigits:2,maximumFractionDigits:2});
export function servicesMatrixHtml(m,dimensionLabel='Departamento'){
 const grouped=m.headerGroups.length>0,columns=[{className:'account-heading'}];
 m.headerGroups.forEach((g,index)=>{for(let i=0;i<g.span;i++)columns.push({className:`dimension-cell dimension-tone-${index%2}${i===0?' dimension-start':''}${i===g.span-1?' dimension-total':''}`});});
 if(m.grandTotal)columns.push({className:'grand-total'});
 const cls=index=>columns[index]?.className||(index>0?'amount-cell':'account-heading');
 const groups=grouped?`<tr><th rowspan="2" scope="col" class="account-heading">Cuenta / Descripción</th>${m.headerGroups.map((g,index)=>`<th colspan="${g.span}" scope="colgroup" class="dimension-heading dimension-start dimension-tone-${index%2}"><span class="dimension-kind">${esc(dimensionLabel)}</span> <strong>${esc(g.name)}</strong></th>`).join('')}${m.grandTotal?'<th rowspan="2" scope="col" class="num grand-total">Total general</th>':''}</tr>`:'';
 const subheaders=m.headers.slice(grouped?1:0,grouped?-1:undefined).map((v,i)=>{const index=grouped?i+1:i;return`<th scope="col" class="${index>0?'num ':''}${cls(index)}${grouped?' dimension-subheading':''}">${esc(grouped?v.slice(v.lastIndexOf(' · ')+3):v)}</th>`;}).join('');
 const row=cells=>cells.map((v,index)=>`<td class="${index>0?'num ':''}${cls(index)}">${esc(typeof v==='number'?money(v):v)}</td>`).join('');
 return`<thead>${groups}<tr>${subheaders}</tr></thead><tbody>${m.rows.map(r=>`<tr>${row(r)}</tr>`).join('')||`<tr><td colspan="${m.headers.length}">No hay movimientos para estos filtros.</td></tr>`}</tbody><tfoot><tr>${row(m.totals)}</tr></tfoot>`;
}

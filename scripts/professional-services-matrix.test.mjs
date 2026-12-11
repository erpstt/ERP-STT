import test from'node:test';import assert from'node:assert/strict';import{servicesMatrixTable}from'../public/professional-services-matrix.js';
const cell=(account,type,amount,dimension_id='TOTAL')=>({account_id:account,account_number:String(account),account_name:'Honorarios',type,amount,dimension_id});
test('distribution pivots internal/external into one account row and reconciles the total',()=>{
 const data={filters:{columnView:'TOTAL'},columns:[{id:'TOTAL',name:'Total'}],matrix:[cell(613001,'EXTERNO',250),cell(613010,'EXTERNO',500),cell(613010,'INTERNO',1000)]};
 assert.deepEqual(servicesMatrixTable(data),{headers:['Cuenta / Descripción','Interno','Externo','Total'],rows:[['613001 · Honorarios',0,250,250],['613010 · Honorarios',1000,500,1500]],totals:['Total del grupo 613',1000,750,1750],headerGroups:[],grandTotal:false,partial:false});
 data.matrix.push(cell(613010,'OTROS',-50));const withOther=servicesMatrixTable(data);assert.deepEqual(withOther.headers,['Cuenta / Descripción','Interno','Externo','Otros orígenes','Total']);assert.equal(withOther.totals.at(-1),1700);assert.equal(withOther.rows[1].at(-2),-50);
});
test('dimension columns retain each origin and a complete account total without duplicating accounts',()=>{
 const data={filters:{columnView:'DEPARTMENT'},columns:[{id:'A',name:'Finanzas'},{id:'B',name:'Legal'}],matrix:[cell(613001,'INTERNO',100,'A'),cell(613001,'EXTERNO',50,'A'),cell(613001,'EXTERNO',75,'B')]};
 const matrix=servicesMatrixTable(data);assert.equal(matrix.rows.length,1);assert.deepEqual(matrix.rows[0].slice(1),[100,50,150,0,75,75,225]);assert.deepEqual(matrix.headerGroups,[{name:'Finanzas',span:3},{name:'Legal',span:3}]);
 const panel=servicesMatrixTable(data,data.columns.slice(0,1));assert.equal(panel.headers.at(-1),'Total general');assert.deepEqual(panel.rows[0].slice(1),[100,50,150,225]);
 const empty=servicesMatrixTable({filters:{columnView:'DEPARTMENT'},matrix:[],columns:[]});assert.deepEqual(empty.headers,['Cuenta / Descripción','Interno','Externo','Total']);assert.deepEqual(empty.totals,['Total del grupo 613',0,0,0]);
});

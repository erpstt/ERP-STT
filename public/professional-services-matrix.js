export function servicesMatrixTable(data,columns=data.columns){
 const origins=['INTERNO','EXTERNO',...(data.matrix.some(cell=>cell.type==='OTROS')?['OTROS']:[])];
 const labels={INTERNO:'Interno',EXTERNO:'Externo',OTROS:'Otros orígenes'},grouped=data.filters.columnView!=='TOTAL'&&columns.length>0,accounts=new Map();
 for(const cell of data.matrix){const id=String(cell.account_id);if(!accounts.has(id))accounts.set(id,{label:cell.account_number+' · '+cell.account_name,values:new Map(),total:0});const account=accounts.get(id),key=cell.dimension_id+'|'+cell.type;account.values.set(key,(account.values.get(key)||0)+Number(cell.amount));account.total+=Number(cell.amount);}
 const headers=['Cuenta / Descripción'],headerGroups=[];
 for(const column of columns){const names=[...origins.map(type=>labels[type]),'Total'];headers.push(...names.map(name=>grouped?column.name+' · '+name:name));headerGroups.push({name:column.name,span:names.length});}
 if(!columns.length)headers.push(...origins.map(type=>labels[type]),'Total');
 const partial=columns.length<data.columns.length;
 if(grouped)headers.push(partial?'Total general':'Total');
 const rows=[...accounts.values()].map(account=>{const values=[];for(const column of columns){const amounts=origins.map(type=>account.values.get(column.id+'|'+type)||0);values.push(...amounts,amounts.reduce((sum,n)=>sum+n,0));}if(!columns.length)values.push(...origins.map(()=>0),0);if(grouped)values.push(account.total);return[account.label,...values];});
 const totals=['Total del grupo 613',...headers.slice(1).map((_,i)=>rows.reduce((sum,row)=>sum+Number(row[i+1]),0))];
 return{headers,rows,totals,headerGroups:grouped&&columns.length?headerGroups:[],grandTotal:grouped,partial};
}

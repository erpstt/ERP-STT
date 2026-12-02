// Structured text only: the browser and email worker share the same PDF layout.
export function buildAccountStatementSnapshot(data){
 const cell=(text,numeric=false,span=1)=>({text:String(text??''),numeric,span});
 return{scope:'accounting',layout:'account-statement',title:'Estado de cuenta',company:data.company,period:data.cutoff,currency:data.currency,blocks:[
  {kind:'heading',text:data.partyName},
  {kind:'text',text:[data.partyLabel,data.partyCode,data.partyTax,data.partyContact].filter(Boolean).join('\n')},
  {kind:'metric',text:'Saldo pendiente\n'+data.balance},
  {kind:'heading',text:'Resumen de antigüedad'},
  {kind:'table',rows:[{header:true,cells:data.aging.map(item=>cell(item.label))},{header:false,cells:data.aging.map(item=>cell(item.value,true))}]},
  {kind:'heading',text:'Documentos pendientes'},
  {kind:'table',rows:[{header:true,cells:['Documento','Emisión','Vencimiento','Días','Monto original','Aplicado','Saldo'].map((label,index)=>cell(label,index>=3))},...data.documents.map(values=>({header:false,cells:values.map((value,index)=>cell(value,index>=3))})),{header:false,cells:[cell('Saldo pendiente',false,6),cell(data.documentBalance??data.balance,true)]}]},
  ...data.summary.map(item=>({kind:'metric',text:item.label+'\n'+item.value}))
 ]};
}

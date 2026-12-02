// Only bounded, embedded raster images are accepted; PDF generation never loads URLs.
export function safeAccountStatementLogo(value){
 if(typeof value!=='string'||value.length>1400000)return'';
 const match=/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);if(!match||match[2].length%4)return'';
 const size=match[2].length*3/4-(match[2].endsWith('==')?2:match[2].endsWith('=')?1:0);if(size<=0||size>1048576)return'';
 try{const bytes=atob(match[2].slice(0,48));if(match[1]==='jpeg')return bytes.charCodeAt(0)===255&&bytes.charCodeAt(1)===216&&bytes.charCodeAt(2)===255?value:'';
  if(![137,80,78,71,13,10,26,10].every((n,i)=>bytes.charCodeAt(i)===n)||bytes.length<24)return'';
  const uint=offset=>[0,1,2,3].reduce((n,i)=>n*256+bytes.charCodeAt(offset+i),0);return uint(16)>0&&uint(16)<=4096&&uint(20)>0&&uint(20)<=4096?value:'';
 }catch{return'';}
}
// Structured text and the optional embedded company logo only.
export function buildAccountStatementSnapshot(data){
 const cell=(text,numeric=false,span=1)=>({text:String(text??''),numeric,span});
 const companyLogo=safeAccountStatementLogo(data.companyLogo);
 return{scope:'accounting',layout:'account-statement',...(companyLogo?{companyLogo}:{}),title:'Estado de cuenta',company:data.company,period:data.cutoff,currency:data.currency,blocks:[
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

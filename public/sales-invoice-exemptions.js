export function salesLineExemption({base,rate,date,cabys,authorizations,isCr,isVat}){
 const gross=Math.round(base*rate*10000)/1000000;
 if(!isCr||!isVat||!(rate>0))return{net:gross,exempt:0};
 const candidates=(authorizations??[]).filter(a=>a.vigenciaDesde<=date&&(!a.vigenciaHasta||a.vigenciaHasta>=date)&&
  !['01','05','06','07','11'].includes(a.tipoDocumento)&&(a.aplicaTodos===true||a.cabys?.includes(cabys)));
 if(candidates.length>1)return{net:gross,exempt:0,error:'Hay varias exoneraciones vigentes. Revise la ficha fiscal del cliente.'};
 const a=candidates[0];if(!a)return{net:gross,exempt:0};
 const grossTax=Math.round(base*rate*1000)/100000,exempt=Math.round(base*Math.min(rate,Number(a.tarifaExonerada))*1000)/100000;
 return{net:grossTax-exempt,exempt,number:a.numeroDocumento};
}

import {validateDominicanFiscal,validateDominicanSettlement,type DominicanFiscalRecord as Fiscal,type DominicanFiscalSettlement as Settlement} from './dominican-fiscal.js';
export type Format='606'|'607';
export type Payment={id:number;date:string;amount:number;nativeAmount?:string;nativeWithholding:number;fiscal:Settlement|null;version:number};
export type Document={kind:string;id:number;invoiceId:number|null;number:string;date:string;total:number|null;tax:number|null;due:number|null;nativeDue?:string;invoiceWithholding:number;posted:boolean;reversed:boolean;currency:string;rate:number;fiscal:Fiscal|null;version:number;payments:Payment[];originalNcf?:string;originalDate?:string;originalTotal?:number|null;originalBase?:number|null};
export type ReportSource={schemaVersion:1;subsidiaryId:number;company:string;rnc:string;period:string;format:Format;regime:'electronic'|'traditional'|'mixed'|null;sameRncCount:number;localCurrency:string;documents:Document[];snapshotId?:number;generatedAt?:string};
export type Issue={kind:string;id:number;number:string;message:string;url:string};
export type ReportLine={kind:string;id:number;number:string;ncf:string;reason:'EMISION'|'RETENCION_POSTERIOR';sign:number;fields:string[];base:number;itbis:number;retainedItbis:number;retainedIsr:number;total:number};
export const headers606=['RNC o Cédula','Tipo Id','Tipo Bienes y Servicios Comprados','NCF','NCF Modificado','Fecha Comprobante','Fecha Pago','Monto en Servicios','Monto en Bienes','Total Monto Facturado','ITBIS Facturado','ITBIS Retenido','ITBIS Proporcional','ITBIS al Costo','ITBIS por Adelantar','ITBIS Percibido','Tipo Retención ISR','Retención Renta','ISR Percibido','Impuesto Selectivo','Otros Impuestos','Propina Legal','Forma de Pago'];
export const headers607=['RNC/Cédula/Pasaporte','Tipo Identificación','NCF','NCF Modificado','Tipo Ingreso','Fecha Comprobante','Fecha Retención','Monto Facturado','ITBIS Facturado','ITBIS Retenido por Terceros','ITBIS Percibido','Retención Renta por Terceros','ISR Percibido','Impuesto Selectivo','Otros Impuestos','Propina Legal','Efectivo','Cheque/Transferencia/Depósito','Tarjeta','Venta a Crédito','Bonos','Permuta','Otras Formas'];
export const cents=(value:number)=>{if(!Number.isSafeInteger(value)||value<0)throw Error('Importe fiscal fuera de rango.');return `${Math.floor(value/100)}.${String(value%100).padStart(2,'0')}`;};
const date=(value:string)=>value.replaceAll('-','');
const periodOf=(value:string)=>value.slice(0,7).replace('-','');
function originalUnits(value:string){if(!/^\d+(?:\.\d{1,6})?$/.test(value))throw Error('El importe original no permite determinar la liquidación del comprobante.');const [whole,fraction='']=value.split('.');return BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0'));}
const paymentKeys=['cash','bank','card','credit','voucher','barter','other'] as const;
export function fiscalDocumentUrl(kind:string,id:number){const purchase=kind.startsWith('purchase'),note=kind.endsWith('credit')||kind.endsWith('debit');return note?`/${purchase?'supplier':'sales'}-note-view.html?kind=${kind.endsWith('credit')?'CREDIT':'DEBIT'}&id=${id}`:`/${purchase?'supplier':'sales'}-invoice-view.html?id=${id}`;}
export function buildDominicanReport(source:ReportSource){
 if(source.schemaVersion!==1||!/^20\d{2}(0[1-9]|1[0-2])$/.test(source.period)||source.period<'201807'||!['606','607'].includes(source.format))throw Error('Período o versión fiscal no admitidos.');
 const errors:Issue[]=[],warnings:string[]=[],lines:ReportLine[]=[],excluded:{kind:string;id:number;number:string;reason:string}[]=[];
 const consumption={count:0,base:0,itbis:0,total:0,selectiveTax:0,otherTax:0,legalTip:0,methods:Object.fromEntries(paymentKeys.map(k=>[k,0])) as Record<typeof paymentKeys[number],number>};
 const issue=(doc:Document,message:string)=>errors.push({kind:doc.kind,id:doc.id,number:doc.number,message,url:fiscalDocumentUrl(doc.kind,doc.id)});
 const global=(message:string)=>errors.push({kind:'report',id:0,number:source.company,message,url:''});
 if(!/^(\d{9}|\d{11})$/.test(source.rnc))global('El RNC de la subsidiaria debe tener 9 u 11 dígitos.');
 if(source.localCurrency!=='DOP')global('La moneda funcional debe ser DOP para conciliar con la contabilidad.');
 if(source.sameRncCount!==1)global('El RNC pertenece a varias subsidiarias: se requiere consolidar su información antes de remitir.');
 if(!source.regime)global('Confirme el régimen de facturación de la subsidiaria.');
 const seen=new Set<string>();let netBase=0,netItbis=0,netTotal=0,withheldItbis=0,withheldIsr=0,accountingTotal=0,accountingUnknown=0;
 for(const doc of source.documents){
  if(!doc.posted||doc.reversed){excluded.push({kind:doc.kind,id:doc.id,number:doc.number,reason:'Documento sin contabilizar o revertido'});continue;}
  const current=periodOf(doc.date)===source.period;
  if(current){if(doc.total===null||!Number.isSafeInteger(doc.total))accountingUnknown++;else accountingTotal+=(doc.kind.endsWith('credit')?-1:1)*doc.total;}
  const payments=[...doc.payments].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);
  const paidBefore=payments.filter(p=>periodOf(p.date)<source.period).reduce((sum,p)=>sum+p.amount,0),paid=payments.reduce((sum,p)=>sum+p.amount,0);
  let fullyPaid=doc.due!==null&&paid>=doc.due&&doc.due>0,wasPending=paidBefore<(doc.due??0);
  // Six-decimal original amounts determine settlement; DOP cents are only
  // the fiscal presentation. Older stored snapshots keep their prior basis.
  if(doc.nativeDue!==undefined&&payments.every(p=>p.nativeAmount!==undefined)){const due=originalUnits(doc.nativeDue),paidOriginal=payments.reduce((sum,p)=>sum+originalUnits(p.nativeAmount!),0n),beforeOriginal=payments.filter(p=>periodOf(p.date)<source.period).reduce((sum,p)=>sum+originalUnits(p.nativeAmount!),0n);fullyPaid=due>0n&&paidOriginal>=due;wasPending=beforeOriginal<due;}
  const closing=fullyPaid&&wasPending&&payments.length?payments.at(-1):undefined;
  const closingThisMonth=closing&&periodOf(closing.date)===source.period;
  if(!current&&!closingThisMonth)continue;
  if(!current&&!payments.some(p=>p.nativeWithholding>0||(p.fiscal?.itbisWithheld||0)+(p.fiscal?.isrWithheld||0)>0))continue;
  const originalErrorCount=errors.length;
  if(!doc.fiscal){issue(doc,'Complete la captura fiscal del comprobante.');continue;}
  const f=doc.fiscal,base=f.goods+f.services,total=base+f.itbis+f.selectiveTax+f.otherTax+f.legalTip;
  try{for(const message of validateDominicanFiscal(f))issue(doc,message);}catch{issue(doc,'La captura fiscal está incompleta o tiene una estructura inválida.');continue;}
  if(errors.length!==originalErrorCount)continue;
  if(f.format!==source.format)issue(doc,'El formato fiscal no coincide con el documento de origen.');
  if(f.documentDate!==doc.date)issue(doc,'La fecha fiscal cambió respecto del documento contable.');
  if(doc.total===null||!Number.isSafeInteger(doc.total)||total!==doc.total)issue(doc,'Los importes fiscales en DOP no concilian con el total del comprobante convertido a su tasa de emisión.');
  if(doc.tax===null||!Number.isSafeInteger(doc.tax)||f.itbis+f.selectiveTax+f.otherTax!==doc.tax)issue(doc,'Los impuestos fiscales no concilian con los impuestos de las líneas contables del comprobante.');
  if(!Number.isSafeInteger(total)||total<0||[base,f.itbis,f.itbisCost,f.itbisProportional,f.selectiveTax,f.otherTax,f.legalTip].some(n=>cents(n).length>12))issue(doc,'Los importes exceden la longitud del formato DGII.');
  const ncfType=f.ncf.slice(1,3),note=doc.kind.endsWith('credit')||doc.kind.endsWith('debit'),credit=doc.kind.endsWith('credit');
  if(!['01','02','03','04','11','12','13','14','15','16','17','31','32','33','34','41','43','44','45','46','47'].includes(ncfType)||(f.ncf.startsWith('B')?Number(ncfType)>=31:Number(ncfType)<31))issue(doc,'Tipo de comprobante fiscal no reconocido para la serie indicada.');
  if(base<=0)issue(doc,'El monto facturado debe ser mayor que cero.');
  const expectedNote=f.ncf.startsWith('E')?(credit?'34':'33'):(credit?'04':'03');
  if(note&&(ncfType!==expectedNote||!f.modifiedNcf))issue(doc,'El NCF de la nota y el comprobante modificado no corresponden al tipo de documento.');
  if(!note&&['03','04','33','34'].includes(ncfType))issue(doc,'El tipo de NCF corresponde a una nota, no a una factura.');
  if(!note&&f.modifiedNcf)issue(doc,'Solo las notas pueden indicar un comprobante modificado.');
  if(note&&!doc.originalNcf)issue(doc,'Complete la captura fiscal de la factura original para validar el NCF modificado.');
  if(note&&f.identityType===0){const amount=f.modifiedNcf?.startsWith('E32')?doc.originalTotal:doc.originalBase;if(amount===null||amount===undefined||amount>=25000000)issue(doc,'La nota debe identificar al comprador: la factura original no acredita la excepción de consumo bajo el umbral fiscal.');}
  if(note&&doc.originalNcf&&f.modifiedNcf!==doc.originalNcf)issue(doc,'El NCF modificado no coincide con la factura vinculada.');
  if(credit&&doc.originalDate&&Math.round((Date.parse(doc.date)-Date.parse(doc.originalDate))/86400000)>30&&f.itbis>0)issue(doc,'La nota de crédito supera 30 días desde la factura y contiene devolución de ITBIS; revise su tratamiento fiscal.');
  if(source.format==='606'&&(![1,2].includes(f.identityType)||['02','12','17','32','47'].includes(ncfType)))issue(doc,'Tipo de identificación o comprobante no admitido en el 606; revise si corresponde a otro formato.');
  if(source.format==='606'&&['13','43'].includes(ncfType)&&f.itbis>0)issue(doc,'Los comprobantes de gastos menores no deben transparentar ITBIS.');
  if(source.format==='606'&&['13','43'].includes(ncfType)&&f.identity!==source.rnc)issue(doc,'Los gastos menores deben identificar el RNC de la propia compañía.');
  if(source.format==='606'&&['11','41'].includes(ncfType)&&f.identityType!==2)issue(doc,'El comprobante de compras requiere la cédula del proveedor.');
  let retainedItbis=f.withheldItbis||0,retainedIsr=f.withheldIsr||0,retentionDate=(f.withheldItbis||0)+(f.withheldIsr||0)>0?f.withholdingDate||'':'',isrType=f.isrType||0;
  if(retainedItbis+retainedIsr!==doc.invoiceWithholding)issue(doc,'La retención fiscal al facturar no concilia con la retención contable del comprobante.');
  if(retainedItbis+retainedIsr>0&&retentionDate!==doc.date)issue(doc,'La retención reconocida al facturar debe conservar la fecha del comprobante.');
  if(!current){retainedItbis=0;retainedIsr=0;retentionDate='';isrType=0;}
  let method=f.purchasePaymentMethod||0;
  if(closingThisMonth){
   const types=new Set<number>();
   for(const payment of payments){
    if(!payment.fiscal){if(payment.nativeWithholding>0)issue(doc,`Complete la captura fiscal de la retención del pago/cobro #${payment.id}.`);continue;}
    const e=payment.fiscal;try{for(const message of validateDominicanSettlement(e,source.format))issue(doc,message);}catch{issue(doc,`Captura inválida del pago/cobro #${payment.id}.`);continue;}
    if(e.sourceId!==String(doc.id)||e.eventId!==String(payment.id)||e.date!==payment.date||e.amount!==payment.amount)issue(doc,`El pago/cobro #${payment.id} no concilia con su aplicación, fecha o importe en DOP.`);
    if(e.itbisWithheld+e.isrWithheld!==payment.nativeWithholding)issue(doc,`La retención fiscal del pago/cobro #${payment.id} no concilia con contabilidad.`);
    retainedItbis+=e.itbisWithheld;retainedIsr+=e.isrWithheld;if(e.isrWithheld>0)types.add(e.isrType||0);
   }
   if(types.size>1)issue(doc,'El comprobante tiene varios tipos de ISR: revise su clasificación antes de generar el TXT.');
   if(types.size)isrType=[...types][0];
   if(retainedItbis+retainedIsr>0||source.format==='606')retentionDate=closing.date;
   if(source.format==='606'&&method===4){method=closing.fiscal?.paymentMethod||0;if(!method||method===4)issue(doc,'Indique la forma de pago efectiva en la captura del último pago de la factura.');}
  }
  if(!current&&retainedItbis+retainedIsr===0)continue;
  if(retainedItbis>f.itbis||retainedIsr>base)issue(doc,'Las retenciones superan el impuesto o la base del comprobante.');
  if(source.format==='606'&&retainedIsr>0&&(isrType<1||isrType>9))issue(doc,'Indique el tipo de retención ISR.');
  if(source.format==='606'&&method===4&&!closingThisMonth){if(retainedItbis+retainedIsr>0)issue(doc,'La compra a crédito tiene retenciones reconocidas al facturar: revise su tratamiento.');retainedItbis=0;retainedIsr=0;retentionDate='';isrType=0;}
  const duplicate=source.format==='606'?`${f.identity}:${f.ncf}`:f.ncf;if(seen.has(duplicate))issue(doc,'NCF duplicado para el mismo emisor en este período.');seen.add(duplicate);
  if(errors.length!==originalErrorCount)continue;
  const sign=credit?-1:1,reason=current?'EMISION':'RETENCION_POSTERIOR';
  if(current){netBase+=sign*base;netItbis+=sign*f.itbis;netTotal+=sign*total;}
  withheldItbis+=sign*retainedItbis;withheldIsr+=sign*retainedIsr;
  const consumptionDocument=source.format==='607'&&f.ncf.startsWith('B02');
  if(consumptionDocument&&current){consumption.count++;consumption.base+=base;consumption.itbis+=f.itbis;consumption.total+=total;consumption.selectiveTax+=f.selectiveTax;consumption.otherTax+=f.otherTax;consumption.legalTip+=f.legalTip;for(const key of paymentKeys)consumption.methods[key]+=f.saleMethods?.[key]||0;}
  if(source.format==='607'&&source.regime==='electronic'){excluded.push({kind:doc.kind,id:doc.id,number:doc.number,reason:f.ncf.startsWith('E')?'e-CF: control interno, no se remite nuevamente en 607':'Serie B en emisor electrónico: revisar contingencia y referencia al e-CF'});}
  else if(source.format==='607'&&f.ncf.startsWith('E')){excluded.push({kind:doc.kind,id:doc.id,number:doc.number,reason:'e-CF excluido del TXT 607'});continue;}
  else if(consumptionDocument&&base<25000000){excluded.push({kind:doc.kind,id:doc.id,number:doc.number,reason:'Factura de consumo inferior a RD$250,000: solo resumen OFV'});continue;}
  let fields:string[];
  if(source.format==='606')fields=[f.identity,String(f.identityType),String(f.category).padStart(2,'0'),f.ncf,f.modifiedNcf||'',date(f.documentDate),date(retentionDate),cents(f.services),cents(f.goods),cents(base),cents(f.itbis),cents(retainedItbis),cents(f.itbisProportional),cents(f.itbisCost),cents(f.itbis-f.itbisCost),'',retainedIsr?String(isrType).padStart(2,'0'):'',cents(retainedIsr),'',cents(f.selectiveTax),cents(f.otherTax),cents(f.legalTip),String(method).padStart(2,'0')];
  else fields=[f.identity,f.identityType?String(f.identityType):'',f.ncf,f.modifiedNcf||'',String(f.category),date(f.documentDate),date(retentionDate),cents(base),cents(f.itbis),cents(retainedItbis),'',cents(retainedIsr),'',cents(f.selectiveTax),cents(f.otherTax),cents(f.legalTip),...paymentKeys.map(key=>cents(f.saleMethods?.[key]||0))];
  if(fields.some(value=>/[|\r\n]|[^\x20-\x7e]/.test(value))){issue(doc,'Un campo contiene caracteres o separadores no permitidos en el TXT.');continue;}
  lines.push({kind:doc.kind,id:doc.id,number:doc.number,ncf:f.ncf,reason,sign,fields,base,itbis:f.itbis,retainedItbis,retainedIsr,total});
 }
 if(lines.length>(source.format==='606'?10000:65000))global('El detalle excede la capacidad de la herramienta oficial; revise la remisión con DGII.');
 const noRemittance=source.format==='607'&&source.regime==='electronic';
 if(noRemittance)warnings.push('Emisor 100 % electrónico: el 607 es exclusivamente de control interno. No remitir los e-CF nuevamente.');
 if(!source.documents.length)warnings.push('Sin operaciones registradas: revise la obligación de presentación informativa en la Oficina Virtual según el régimen.');
 if(consumption.count)warnings.push('El resumen de consumo incluye todas las facturas B02, incluso las que aparecen individualmente en el detalle.');
 warnings.push('Alcance: facturas y notas de Compras/Ventas y sus pagos/cobros. Concilie los gastos bancarios y asientos manuales fuera de estos módulos antes de presentar.');
 const canExportTxt=!errors.length&&!noRemittance&&lines.length>0;
 return {source,headers:source.format==='606'?headers606:headers607,lines,errors,warnings,excluded,consumption,summary:{netBase,netItbis,netTotal,withheldItbis,withheldIsr,accountingTotal,accountingUnknown,difference:accountingTotal-netTotal,documents:source.documents.length,records:lines.length},canExportTxt,noRemittance,informative:!source.documents.some(d=>d.posted&&!d.reversed&&periodOf(d.date)===source.period)&&!lines.length};
}
export type DominicanReport=ReturnType<typeof buildDominicanReport>;
export function dominicanTxt(report:DominicanReport){if(!report.canExportTxt)throw Object.assign(Error('Corrija los errores o revise la obligación de remisión antes de generar el TXT.'),{status:409});return [report.source.format,report.source.rnc,report.source.period,String(report.lines.length)].join('|')+'\r\n'+report.lines.map(line=>line.fields.join('|')).join('\r\n')+'\r\n';}

type Data = Record<string, any>;

const documentFields = [
  'tipoDocumento','numeroDocumento','fechaEmision','nombreInstitucion',
  'tipoDocumentoOTRO','nombreInstitucionOtros','articulo','inciso','tarifaExonerada'
];
const noteOnly = ['01','05','06','07','11'];
const requiredArticle = ['02','03','06','07','08'];
export const vatRates: Readonly<Record<string,number>> = {'01':0,'02':1,'03':2,'04':4,'05':0,'06':4,'07':8,'08':13,'09':0.5,'10':0,'11':0};
const money = (number:number) => Math.round(number*100000)/100000;
const exemptionDocumentTypes = new Set(['01','02','03','04','08']);

function date(value:unknown) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return '';
  const stamp=Date.parse(value);
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value?value:'';
}

export function exemptionFields(value:Data):Data {
  return Object.fromEntries(documentFields.filter(key=>value[key]!==undefined).map(key=>[key,value[key]]));
}

export function exemptionRules(value:Data) {
  const issues:string[]=[];
  if(requiredArticle.includes(value.tipoDocumento)&&!Number.isInteger(value.articulo))
    issues.push('Indique el artículo que autoriza la exoneración.');
  if(value.articulo!==undefined&&(!Number.isInteger(value.inciso)||value.inciso<0))
    issues.push('Indique el inciso. Use 0 si el artículo carece de incisos.');
  if(value.tipoDocumento==='99'&&!value.tipoDocumentoOTRO)issues.push('Describa el otro tipo de autorización.');
  if(value.nombreInstitucion==='99'&&!value.nombreInstitucionOtros)issues.push('Indique el nombre de la otra institución.');
  return issues;
}

export function normalizeExemption(value:Data):{issues:string[];data:Data} {
  const rules=exemptionRules(value);
  const issued=date(value.fechaEmision?.slice?.(0,10));
  const start=date(value.vigenciaDesde)||issued;
  const end=date(value.vigenciaHasta);
  if(!issued||!start||(value.vigenciaDesde&&!date(value.vigenciaDesde))||(value.vigenciaHasta&&!end)||(end&&end<start)||issued>start)
    rules.push('Revise la fecha de emisión y las fechas de vigencia.');
  if(!(value.tarifaExonerada>0&&value.tarifaExonerada<=99.99))rules.push('Ingrese los puntos de IVA autorizados.');
  if(!/^(0[1-9]|1[0-2]|99)$/.test(value.nombreInstitucion??''))rules.push('Seleccione la institución emisora.');
  const cabys=Array.isArray(value.cabys)?[...new Set(value.cabys)]:[];
  if(cabys.length>100||cabys.some(code=>typeof code!=='string'||!/^\d{13}$/.test(code)))rules.push('Ingrese hasta 100 códigos CABYS de 13 dígitos por autorización.');
  if(value.aplicaTodos!==true&&!cabys.length)rules.push('Indique los CABYS autorizados o marque que la autorización cubre todos.');
  return {issues:rules,data:{
    ...exemptionFields(value),numeroDocumento:typeof value.numeroDocumento==='string'?value.numeroDocumento.trim():value.numeroDocumento,
    vigenciaDesde:start,vigenciaHasta:end||undefined,cabys:value.aplicaTodos===true?[]:cabys,aplicaTodos:value.aplicaTodos===true
  }};
}

function taxKey(line:Data,tax:Data) {
  return [line.codigoCabys,tax.codigo,tax.codigoTarifa].join('/');
}

export function applyCustomerExemptions(type:string, source:Data, payload:Data) {
  const issues:string[]=[];
  if(!['01','02','03','04'].includes(type)||!Array.isArray(payload.detalle))return issues;
  const profile:Data[]=Array.isArray(source.party?.exoneraciones)?source.party.exoneraciones:[];
  const note=type==='02'||type==='03';
  const original=source.originalFiscal;
  const financialCredit=type==='03'&&payload.referencia?.some?.((ref:Data)=>ref?.codigo==='12');
  const inherit=note&&original&&Array.isArray(original.detalle)&&!financialCredit;
  const originalDate=source.related?.[0]?.date;
  const issueDate=date(payload.fechaEmision?.slice?.(0,10))||new Date(Date.now()-6*3600000).toISOString().slice(0,10);
  const fiscalDate=note&&!financialCredit&&originalDate?originalDate:issueDate;
  const authorizations=profile.filter(item=>item&&item.vigenciaDesde<=fiscalDate&&(!item.vigenciaHasta||item.vigenciaHasta>=fiscalDate)&&
    (note||!noteOnly.includes(item.tipoDocumento)));
  const inherited=new Map<string,Data[]>();
  if(inherit)for(const line of original.detalle)for(const tax of line.impuesto??[]){
    if(!tax.exoneracion)continue;
    const key=taxKey(line,tax);
    const matches=inherited.get(key)??[];
    if(!matches.some(item=>item.numeroDocumento===tax.exoneracion.numeroDocumento&&item.tarifaExonerada===tax.exoneracion.tarifaExonerada))
      inherited.set(key,[...matches,tax.exoneracion]);
  }
  for(const [index,line] of payload.detalle.entries()){
    if(!line||!Array.isArray(line.impuesto))continue;
    for(const tax of line.impuesto){
      if(!tax||tax.codigo!=='01')continue;
      const rate=vatRates[tax.codigoTarifa];
      const stored=source.lines?.[index]?.crTaxSnapshot;
      if(!note&&stored?.version===1){
        if(Number(stored.rate)!==rate||(stored.cabys&&line.codigoCabys!==stored.cabys)){
          issues.push('Línea '+(index+1)+': el CABYS y la tarifa deben coincidir con la exoneración guardada en la factura.');
          continue;
        }
        tax.tarifa=rate;tax.monto=Number(stored.grossTax);
        if(stored.authorization)tax.exoneracion=structuredClone(stored.authorization);
        else delete tax.exoneracion;
        continue;
      }
      if(!rate)continue;
      const matches=inherit?(inherited.get(taxKey(line,tax))??[]):authorizations.filter(item=>item.aplicaTodos===true||item.cabys?.includes(line.codigoCabys));
      if(!matches.length){
        if(tax.exoneracion&&(inherit||Array.isArray(source.party?.exoneraciones)))
          issues.push('Línea '+(index+1)+': la autorización indicada no corresponde a la línea o a la fecha del comprobante.');
        continue;
      }
      const authorization=matches.length===1?matches[0]:matches.find(item=>item.numeroDocumento===tax.exoneracion?.numeroDocumento);
      if(!authorization){
        issues.push('Línea '+(index+1)+': hay varias autorizaciones vigentes. Seleccione la autorización que cubre la línea.');
        continue;
      }
      const base=Number(line.baseImponible??(Number(line.cantidad)*Number(line.precioUnitario)-
        (Array.isArray(line.descuento)?line.descuento:[]).reduce((sum:number,d:Data)=>sum+Number(d?.montoDescuento??0),0)));
      const points=Math.min(rate,Number(authorization.tarifaExonerada));
      if(!(base>0&&points>0))continue;
      tax.tarifa=rate;
      tax.monto=money(base*rate/100);
      tax.exoneracion={...exemptionFields(authorization),tarifaExonerada:points,montoExoneracion:money(base*points/100)};
    }
  }
  return issues;
}

export function validateAppliedExemptions(type:string,source:Data,payload:Data) {
  const issues:string[]=[];
  if(!Array.isArray(payload.detalle))return issues;
  for(const [index,line] of payload.detalle.entries()){
    const taxes=Array.isArray(line?.impuesto)?line.impuesto:[];
    const prefix='Línea '+(index+1)+': ';
    for(const tax of taxes){
      const v=tax?.exoneracion;
      if(!v)continue;
      if(!exemptionDocumentTypes.has(type)){
        issues.push(prefix+'el comprobante '+type+' no admite exoneración en el impuesto.');
        continue;
      }
      if(noteOnly.includes(v.tipoDocumento)&&!['02','03'].includes(type))
        issues.push(prefix+'el tipo de autorización '+v.tipoDocumento+' se reserva para notas de crédito y débito.');
      issues.push(...exemptionRules(v).map(message=>prefix+message));
      if(!(v.montoExoneracion>0&&v.montoExoneracion<=tax.monto)||
         (v.tarifaExonerada!==undefined&&!(v.tarifaExonerada>0&&v.tarifaExonerada<=tax.tarifa)))
        issues.push(prefix+'los puntos y el importe exonerados deben ser positivos y estar dentro del IVA de la línea.');
      if(v.tarifaExonerada>0&&tax.tarifa>0&&Math.abs(tax.monto*v.tarifaExonerada/tax.tarifa-v.montoExoneracion)>.005)
        issues.push(prefix+'el importe exonerado no coincide con los puntos de tarifa declarados.');
      if(['01','02','03','04'].includes(type)){
        const identification=(value:unknown)=>String(value??'').replace(/[\s-]/g,'');
        const customer=identification(source.party?.numeroIdentificacion);
        if(!customer||customer!==identification(payload.receptor?.numeroIdentificacion))
          issues.push(prefix+'la identificación del receptor debe coincidir con la del cliente de la autorización.');
      }
    }
  }
  return issues;
}

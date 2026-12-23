import {createHmac, timingSafeEqual} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {SaxesParser} from 'saxes';
import {contract} from './facturaencr-contract.js';
import {lookupCrTaxpayer,normalizeCrIdentification} from './cr-taxpayer.service.js';
import {enrichPurchaseSource,fillPurchaseDraft,purchaseReferenceCodes,purchaseReferenceDocuments,purchaseReferenceIssues} from './cr-purchase-fiscal.js';
import {applyCustomerExemptions,exemptionFields,normalizeExemption,validateAppliedExemptions,vatRates} from './facturaencr-exemptions.js';
import {fetchSupabase, getSupabaseConfig} from '../../core/database/supabase.client.js';
import {fechaCostaRica, obtenerSerieBCCR} from '../configuration-catalogs/services/bccr-sdde.client.js';
import {cancelBinaryResponse,readBoundedBinaryResponse} from '../../shared/bounded-binary-response.js';

type ObjectData = Record<string, any>;
const providerBase = 'https://api.facturaencr.com/v2/efactura';
const providerFileLimit=15*1024*1024;
const providerIdPattern=/^\w[\w-]{0,79}$/;
const fiscalIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fiscalKeyPattern=/^[0-9A-Za-z]{50}$/;
const documents: Record<string, [string, keyof typeof contract, string]> = {
  '01': ['factura','FacturaRequest','sale'],
  '02': ['nota-debito','NotaDebitoRequest','debit'],
  '03': ['nota-credito','NotaCreditoRequest','credit'],
  '04': ['tiquete','TiqueteRequest','sale'],
  '05': ['mensaje-receptor','MensajeReceptorRequest','purchase'],
  '06': ['mensaje-receptor','MensajeReceptorRequest','purchase'],
  '07': ['mensaje-receptor','MensajeReceptorRequest','purchase'],
  '08': ['factura-compra','FacturaCompraRequest','purchase'],
  '09': ['factura-exportacion','FacturaExportacionRequest','sale'],
  '10': ['recibo-pago','ReciboPagoRequest','payment']
};
const profileFields: Record<string,string[]> = {
  company:['emisorLegalId','codigoActividad','branchCode','terminalCode','tipoIdentificacion','nombre','correoElectronico','ubicacion','telefono'],
  customer:['tipoIdentificacion','numeroIdentificacion','nombre','correoElectronico','codigoActividad','ubicacion','otrasSenasExtranjero','telefono'],
  supplier:['tipoIdentificacion','numeroIdentificacion','nombre','correoElectronico','codigoActividad','ubicacion','otrasSenasExtranjero','telefono'],
  product:['codigoCabys','unidadMedida'],
  tax:['codigo','codigoTarifa']
};
function fail(status:number,message:string):never {
  throw Object.assign(new Error(message),{status});
}
function asObject(value:unknown): ObjectData {
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as ObjectData:{};
}
function picked(value:unknown,keys:string[]) {
  return Object.fromEntries(Object.entries(asObject(value)).filter(([key,item])=>keys.includes(key)&&item!==null&&item!==''));
}
function id(value:unknown) {
  const number=Number(value);
  if(!Number.isSafeInteger(number)||number<=0)fail(400,'Seleccione un registro válido.');
  return number;
}
async function db(name:string,payload:ObjectData,auth?:string) {
  const config=getSupabaseConfig();
  const key=auth?config?.anonKey:process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!config||!key)fail(503,'No está disponible la configuración de Gentia.');
  const response=await fetchSupabase(new URL('/rest/v1/rpc/'+name,config.url),{
    method:'POST',headers:{apikey:key,Authorization:auth||'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(payload)
  });
  const value=await response.json().catch(()=>null);
  if(!response.ok)fail(response.status===401?401:value?.code==='42501'?403:value?.code==='22023'?400:503,
    value?.code==='42501'||value?.code==='22023'?value.message:'No se pudo consultar la facturación electrónica en Gentia.');
  return value;
}
const context=(auth:string,action:string,kind?:string,record?:number,data?:ObjectData)=>
  db('gentia_fe_cr_context',{p_action:action,p_kind:kind,p_id:record,p_data:data},auth);
const track=(action:string,data:ObjectData)=>db('gentia_fe_cr_track',{p_action:action,p:data});
const trackReplacement=(action:string,data:ObjectData)=>db('gentia_fe_cr_replace_document',{p_action:action,p:data});
const transactionDocuments=(auth:string,kind:string,record:number,original=false)=>
  db('gentia_fe_cr_transaction_documents',{p_kind:kind,p_id:record,p_original:original},auth);
type CredentialParts = {key?:string;secret?:string};
type Credentials = Required<CredentialParts>;
function localCredentials(company:number):CredentialParts {
  const prefix='FACTURAENCR_SANDBOX_'+company;
  const key=process.env[prefix+'_API_KEY']?.trim(),secret=process.env[prefix+'_API_SECRET']?.trim();
  if(key||secret)return {key,secret};
  const folder=process.env.FACTURAENCR_SANDBOX_SECRET_DIR;
  if(!folder||!isAbsolute(folder))return {};
  try {
    const file=realpathSync(join(folder,company+'.json'));
    const publicDirectory=realpathSync(resolve('public'));
    const publicRelative=relative(publicDirectory,file);
    if(!publicRelative||(!publicRelative.startsWith('..'+sep)&&!isAbsolute(publicRelative)))return {};
    const value=JSON.parse(readFileSync(file,'utf8'));
    return {key:typeof value.apiKey==='string'?value.apiKey.trim():undefined,
      secret:typeof value.apiSecret==='string'?value.apiSecret.trim():undefined};
  }catch{}
  return {};
}
const isComplete=(parts:CredentialParts):parts is Credentials=>Boolean(parts.key&&parts.secret);
async function credentials(company:number):Promise<CredentialParts> {
  const companyId=id(company);
  const local=localCredentials(companyId);
  if(isComplete(local))return local;
  const saved=await db('gentia_fe_cr_vault_credentials',{p_subsidiary_id:companyId});
  const key=typeof saved?.key==='string'?saved.key.trim():undefined;
  const secret=typeof saved?.secret==='string'?saved.secret.trim():undefined;
  return key||secret?{key,secret}:local;
}
function requiredCredentials(config:CredentialParts) {
  if(!isComplete(config))fail(503,'Configure la llave y el secreto SANDBOX para esta sociedad.');
  return config;
}
async function provider(config:Credentials,path:string,method='GET',payload?:ObjectData,attempt?:string,signal:AbortSignal=AbortSignal.timeout(15000)) {
  return fetch(providerBase+path,{method,redirect:'error',signal,
    headers:{'X-API-Key':config.key,'X-API-Secret':config.secret,
      ...(payload?{'Content-Type':'application/json'}:{}),...(attempt?{'Idempotency-Key':attempt}:{})},
    ...(payload?{body:JSON.stringify(payload)}:{})
  });
}
const providerFileLimitMessage='El archivo supera el límite de descarga.';
const providerFileReadError='No fue posible descargar el archivo de FacturaenCR.';
async function providerDocument(config:Credentials,path:string) {
  const signal=AbortSignal.timeout(15000);
  try {return {reply:await provider(config,path,'GET',undefined,undefined,signal),signal};}
  catch {fail(502,providerFileReadError);}
}
async function providerDocumentBytes(reply:Response,signal:AbortSignal) {
  try {return await readBoundedBinaryResponse(reply,{maxBytes:providerFileLimit,signal,limitMessage:providerFileLimitMessage,readErrorMessage:providerFileReadError});}
  catch(error) {fail(502,error instanceof Error&&error.message===providerFileLimitMessage?providerFileLimitMessage:providerFileReadError);}
}
async function connection(config:CredentialParts,legalId:unknown) {
  if(!isComplete(config)){
    const state=config.key?'FALTA X-API-SECRET':config.secret?'FALTA X-API-KEY':'SIN CREDENCIALES';
    return {state,active:false,environment:'sandbox'};
  }
  const auth=await provider(config,'/auth/verify','POST');
  if(!auth.ok)return {state:auth.status===401?'CREDENCIALES INVÁLIDAS':'PROVEEDOR NO DISPONIBLE',active:false,environment:'sandbox'};
  const info=await auth.json();
  if(info?.ok!==true||info.apiKey?.environment!=='sandbox')return {state:'CREDENCIAL AJENA A SANDBOX',active:false,environment:'sandbox'};
  const scopes=info.apiKey?.scopes;
  if(!Array.isArray(scopes)||!['documents:write','documents:read'].every(scope=>scopes.includes(scope)))
    return {state:'FALTAN PERMISOS EN FACTURAENCR',active:false,environment:'sandbox'};
  if(info.integrator?.status==='suspended')return {state:'CUENTA DEL PROVEEDOR SUSPENDIDA',active:false,environment:'sandbox'};
  if(!legalId)return {state:'FALTA CÉDULA DEL EMISOR',active:false,environment:'sandbox'};
  const certificates=await provider(config,'/certificates');
  if(!certificates.ok)return {state:'NO SE PUDO VERIFICAR EL CERTIFICADO',active:false,environment:'sandbox'};
  const {items}=await certificates.json();
  const certificate=Array.isArray(items)&&items.find((item:ObjectData)=>item.environment==='sandbox'&&!item.shared&&
    item.status==='active'&&(!item.estadoFirma||item.estadoFirma==='usable')&&!item.vencido&&Date.parse(item.notAfter)>Date.now()&&(!item.notBefore||Date.parse(item.notBefore)<=Date.now())&&String(item.emisor?.numeroIdentificacion)===String(legalId));
  return {state:certificate?'ACTIVA EN SANDBOX':'FALTA CERTIFICADO VIGENTE PARA EL EMISOR',active:Boolean(certificate),environment:'sandbox'};
}

type Schema = ObjectData;
function resolveSchema(schema:Schema):Schema {
  if(!schema.$ref)return schema;
  return contract[schema.$ref.split('/').pop() as keyof typeof contract] as Schema;
}
function properties(schema:Schema): Record<string,Schema> {
  const actual=resolveSchema(schema);
  return Object.assign({},...((actual.allOf??[]) as Schema[]).map(properties),actual.properties??{});
}
function validateSchema(schema:Schema,value:any,path:string):string[] {
  const rule=resolveSchema(schema), errors:string[]=[];
  if(value===null&&rule.nullable)return errors;
  const alternatives:Schema[]|undefined=rule.oneOf??rule.anyOf;
  if(alternatives&&!alternatives.some(item=>validateSchema(item,value,path).length===0))return [path+': estructura o valor no admitido.'];
  if(rule.type==='object'&&(!value||typeof value!=='object'||Array.isArray(value)))return [path+': se requiere un objeto.'];
  if(rule.type==='array'&&!Array.isArray(value))return [path+': se requiere una lista.'];
  if(rule.type==='string'&&typeof value!=='string')return [path+': se requiere texto.'];
  if(['number','integer'].includes(rule.type)&&(!Number.isFinite(value)||(rule.type==='integer'&&!Number.isInteger(value))))return [path+': se requiere un número válido.'];
  if(rule.type==='boolean'&&typeof value!=='boolean')return [path+': se requiere un valor verdadero o falso.'];
  if(rule.enum&&!rule.enum.includes(value))errors.push(path+': código no admitido.');
  if(rule.const!==undefined&&rule.const!==value)errors.push(path+': valor no admitido.');
  if(typeof value==='string') {
    if(rule.pattern&&!new RegExp(rule.pattern).test(value))errors.push(path+': formato incorrecto.');
    if((rule.minLength!==undefined&&value.length<rule.minLength)||(rule.maxLength!==undefined&&value.length>rule.maxLength))errors.push(path+': longitud fuera del rango.');
    if(rule.format==='date-time'&&(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value))))errors.push(path+': fecha y hora inválidas.');
    if(rule.format==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))errors.push(path+': correo inválido.');
  }
  if(typeof value==='number'&&((rule.minimum!==undefined&&value<rule.minimum)||(rule.maximum!==undefined&&value>rule.maximum)))errors.push(path+': valor fuera del rango.');
  if(Array.isArray(value)) {
    if((rule.minItems!==undefined&&value.length<rule.minItems)||(rule.maxItems!==undefined&&value.length>rule.maxItems))errors.push(path+': cantidad de elementos inválida.');
    if(rule.items)value.forEach((item,index)=>errors.push(...validateSchema(rule.items,item,path+'.'+(index+1))));
  } else if(value&&typeof value==='object') {
    for(const key of rule.required??[])if(value[key]===undefined||value[key]===null||value[key]==='')errors.push(path+'.'+key+': obligatorio.');
    for(const [key,child] of Object.entries(rule.properties??{}))if(value[key]!==undefined)errors.push(...validateSchema(child as Schema,value[key],path+'.'+key));
  }
  for(const child of rule.allOf??[])errors.push(...validateSchema(child,value,path));
  return errors;
}
function profileData(kind:string,input:unknown) {
  const data=picked(input,profileFields[kind]??[]);
  if(kind==='tax'&&Object.keys(data).length){
    const issues=validateSchema(contract.Impuesto,data,'Equivalencia fiscal');
    if(issues.length)fail(400,issues[0]!);
  }
  const exemptions=asObject(input).exoneraciones;
  if(kind!=='customer'||exemptions===undefined)return data;
  if(!Array.isArray(exemptions)||exemptions.length>15)fail(400,'Ingrese hasta 15 autorizaciones de exoneración por cliente.');
  const numbers=new Set<string>();
  data.exoneraciones=exemptions.map((value,index)=>{
    const prepared=normalizeExemption(asObject(value));
    const label='Exoneración '+(index+1);
    const errors=[...prepared.issues,...validateSchema(contract.Exoneracion,exemptionFields(prepared.data),label)];
    if(errors.length)fail(400,label+'. '+errors[0]);
    const number=String(prepared.data.numeroDocumento).trim().toUpperCase();
    if(numbers.has(number))fail(400,'El número de autorización '+number+' está repetido.');
    numbers.add(number);
    return {...prepared.data,numeroDocumento:number};
  });
  if(Buffer.byteLength(JSON.stringify(data),'utf8')>15000)fail(400,'La ficha fiscal excede el espacio disponible. Reduzca los CABYS de las autorizaciones.');
  return data;
}
const issuerFields=['emisorLegalId','codigoActividad','branchCode','terminalCode'];
const serverFields=['certificateId','emisorLegalId','environment','clave','claveIntegrador','consecutivoNumero','codigoSeguridad','allowResend','pdfBase64','sustituye'];
const fiscalInvoiceTypes=new Set(['01','04','08','09']);
const receiverMessageTypes=new Set(['05','06','07']);
const creditReferenceCodeNames:Readonly<Record<string,string>>={
  '01':'Anula documento de referencia','02':'Corrige monto','04':'Referencia a otro documento',
  '05':'Sustituye comprobante provisional por contingencia','06':'Devolución de mercancía',
  '07':'Sustituye comprobante electrónico','08':'Factura endosada','09':'Nota de crédito financiera',
  '10':'Nota de débito financiera','11':'Proveedor no domiciliado','12':'Nota de crédito financiera por exoneración posterior',
  '13':'Anula documento por error material','14':'Corrige monto por error material',
  '15':'Sustituye comprobante por error material','16':'Sustituye comprobante rechazado','99':'Otro motivo'
};
type FiscalExchange = {date?:string;rate?:number;source?:string;issue?:string};

async function invoiceFiscalExchange(source:ObjectData,payload:ObjectData):Promise<FiscalExchange> {
  const emission=payload.fechaEmision??source.date;
  let date:string;
  try{
    if(typeof emission!=='string'||!emission)throw Error();
    date=fechaCostaRica(emission);
  }catch{
    return {issue:'Revise la fecha de emisión para calcular el tipo de cambio.'};
  }
  if(source.currency==='CRC')return {date,rate:1,source:'Moneda del comprobante (CRC)'};
  if(source.currency==='USD'){
    const registeredRate=Number(source.bccrSellRate);
    if(date===source.date&&Number.isFinite(registeredRate)&&registeredRate>0)
      return {date,rate:registeredRate,source:'Venta de referencia del BCCR'};
    try{
      const rate=(await obtenerSerieBCCR('318',date,date)).get(date);
      if(rate!==undefined)return {date,rate,source:'Venta de referencia del BCCR'};
    }catch{ /* The draft can still be reviewed while the official source is unavailable. */ }
    return {date,issue:`No se pudo obtener el tipo de cambio de venta del BCCR para ${date}. Vuelva a validar cuando la cotización esté disponible.`};
  }
  const rate=Number(Number(source.exchange_rate).toFixed(5));
  if(date===source.date&&source.functionalCurrency==='CRC'&&Number.isFinite(rate)&&rate>0)
    return {date,rate,source:'Cotización registrada en la transacción'};
  return {date,issue:`Gentia no tiene una cotización de ${source.currency} a CRC para la fecha de emisión ${date}.`};
}
function signedIssueDate(xml:string,expectedKey:string):string|undefined {
  const parser=new SaxesParser({xmlns:true});
  let depth=0,namespace='',key='',date='';
  let field:'Clave'|'FechaEmision'|undefined;
  parser.on('doctype',()=>{throw Error('El XML fiscal contiene una declaración de tipo de documento.');});
  parser.on('opentag',tag=>{
    depth++;
    if(depth===1)namespace=tag.uri;
    field=depth===2&&tag.uri===namespace&&(tag.local==='Clave'||tag.local==='FechaEmision')?tag.local:undefined;
  });
  parser.on('text',text=>{
    if(field==='Clave')key+=text;
    if(field==='FechaEmision')date+=text;
  });
  parser.on('closetag',()=>{field=undefined;depth--;});
  parser.write(xml).close();
  const fiscalDate=date.trim();
  if(key.trim()===expectedKey&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(fiscalDate)&&
    Number.isFinite(Date.parse(fiscalDate)))return fiscalDate;
}

async function fiscalReferenceDetails(company:number,key:string) {
  if(!fiscalKeyPattern.test(key))return;
  try {
    const config=await credentials(company);
    if(!isComplete(config))return;
    const reply=await provider(config,'/documents/clave/'+key);
    if(!reply.ok)return;
    const original=await reply.json();
    if(original?.clave!==key||original.environment!=='sandbox'||original.status!=='accepted')return;
    if(typeof original.documentId!=='string'||!providerIdPattern.test(original.documentId))return;
    const {reply:signed,signal}=await providerDocument(config,'/documents/'+encodeURIComponent(original.documentId)+'/xml');
    if(!signed.ok||!(signed.headers.get('content-type')??'').startsWith('application/xml')){cancelBinaryResponse(signed);return;}
    const xml=await providerDocumentBytes(signed,signal);
    if(xml.length<=providerFileLimit){
      const issueDate=signedIssueDate(xml.toString('utf8'),key);
      const balance=original.credito?.saldo;
      if(issueDate)return {issueDate,balance:Number.isFinite(balance)?balance:undefined,currency:original.currency};
    }
  } catch {
    // The user can review and save the draft while the fiscal original is unavailable.
  }
}

function basePayload(type:string,source:ObjectData,referenceIssueDate?:string) {
  const [,schema]=documents[type]!;
  const props=properties(contract[schema]);
  const company=picked(source.company,issuerFields);
  const party=picked(source.party,profileFields.customer!);
  if(party.numeroIdentificacion)party.numeroIdentificacion=['05','06'].includes(party.tipoIdentificacion)
    ?String(party.numeroIdentificacion).trim():normalizeCrIdentification(party.numeroIdentificacion);
  if(party.correoElectronico)party.correoElectronico=String(party.correoElectronico).split(/[;,]/)[0]?.trim();
  if(receiverMessageTypes.has(type))return {
    ...picked(company,Object.keys(props)),environment:'sandbox',mensaje:type,totalFactura:Number(source.total),
    fechaEmisionDoc:source.date+'T00:00:00-06:00',emisor:picked(party,['tipoIdentificacion','numeroIdentificacion','nombre'])
  };
  const references=(source.related??[]).filter((item:ObjectData)=>item.key).map((item:ObjectData)=>({
    tipoDocumento:item.type,numero:item.key,
    fechaEmision:type==='03'?referenceIssueDate:(item.originalSale?.fechaEmision||item.date+'T00:00:00-06:00'),
    ...(type==='03'?{}:{codigo:type==='10'?'17':'01',razon:type==='10'?'Pago a comprobante electrónico':'Ajuste de comprobante electrónico'})
  }));
  const result:ObjectData={...picked(company,Object.keys(props)),environment:'sandbox',currency:source.currency};
  const days=source.saleTerms?.days;
  const saleCondition=days===0?'01':'02';
  if((documents[type]![2]==='sale'||type==='08')&&Number.isInteger(days)&&days>=0&&days<=99999&&props.condicionVenta?.enum?.includes(saleCondition)){
    result.condicionVenta=saleCondition;
    if(days>0&&props.plazoCredito)result.plazoCredito=String(days);
  }
  if(type==='03'&&source.related?.[0]?.originalSale){
    const original=source.related[0].originalSale;
    Object.assign(result,picked(original,['condicionVenta','condicionVentaOtros','plazoCredito']));
    if(Array.isArray(original.medioPago)&&original.medioPago.length){
      const sameTotal=Number(original.total)===Number(source.total);
      result.medioPago=original.medioPago.map((method:unknown)=>typeof method==='string'?method:
        picked(method,sameTotal?['tipo','otros','monto']:['tipo','otros']));
    }
  }
  if(source.currency!=='CRC'&&source.functionalCurrency==='CRC')result.exchangeRate=Number(source.exchange_rate);
  if(type==='10') {
    result.receptor=picked(party,['tipoIdentificacion','numeroIdentificacion','nombre','correoElectronico']);
    result.detalle=(source.related??[]).map((item:ObjectData)=>({detalle:'Pago de '+item.number,subtotal:Number(item.amount)}));
  } else {
    if(type==='08')result.receptor=party;
    else if(party.numeroIdentificacion||type==='01')result.receptor=party;
    result.detalle=source.lines.map((line:ObjectData)=>({
      ...picked(line.producto,['codigoCabys','unidadMedida']),cantidad:Number(line.cantidad),precioUnitario:Number(line.precioUnitario),detalle:line.detalle??'',
      ...(line.impuesto?{impuesto:[{...picked(line.impuesto,['codigo','codigoTarifa']),tarifa:Number(line.tarifa??0),monto:Number(line.impuestoERP??0)}]}:{})
    }));
  }
  if(references.length)result.referencia=references;
  if(type==='08'){
    if(source.purchaseDefaults?.paymentMethod)result.medioPago=[source.purchaseDefaults.paymentMethod];
    if(source.purchaseDefaults?.memo)result.observaciones=String(source.purchaseDefaults.memo).slice(0,500);
    result.detalle.forEach((line:ObjectData)=>{line.unidadMedida??='Unid';});
    if(!result.referencia)result.referencia=[{numero:source.number,fechaEmision:source.date+'T00:00:00-06:00',codigo:'04',razon:purchaseReferenceCodes['04']}];
  }
  return result;
}
type PaymentReferences = {references:ObjectData[];condition?:string;issues:string[]};

async function paymentReferences(source:ObjectData):Promise<PaymentReferences> {
  const result:PaymentReferences={references:[],issues:[]};
  const applied=source.related??[];
  if(!applied.length||applied.length>10){
    result.issues.push('El recibo requiere entre una y diez facturas electrónicas aplicadas.');
    return result;
  }
  const customer=normalizeCrIdentification(source.party?.numeroIdentificacion);
  for(const invoice of applied){
    if(!fiscalKeyPattern.test(invoice.key??'')||!['01','19'].includes(invoice.type)){
      result.issues.push(`${invoice.number}: falta una factura electrónica aceptada por Hacienda.`);
      continue;
    }
    const condition=invoice.saleCondition==='08'?'09':invoice.saleCondition==='10'?'11':undefined;
    if(!condition||result.condition&&result.condition!==condition){
      result.issues.push(`${invoice.number}: revise que las facturas correspondan a la misma condición de venta con pago diferido.`);
      continue;
    }
    if(!customer||normalizeCrIdentification(invoice.receiverId)!==customer){
      result.issues.push(`${invoice.number}: la identificación fiscal debe coincidir con la del cliente del cobro.`);
      continue;
    }
    result.condition=condition;
    result.references.push({tipoDocumento:invoice.type,numero:invoice.key,codigo:'17',razon:'Pago a comprobante electrónico'});
  }
  if(result.issues.length)return result;
  await Promise.all(result.references.map(async (reference,index)=>{
    const original=await fiscalReferenceDetails(source.subsidiary_id,reference.numero);
    reference.fechaEmision=original?.issueDate;
    if(!original)result.issues.push(`${applied[index].number}: no se pudo verificar la fecha y hora del XML original.`);
  }));
  return result;
}
function restoreFiscalFields(authoritative:unknown,edits:unknown,locked:string[],path=''):any {
  if(Array.isArray(authoritative)){
    const values=Array.isArray(edits)?edits:[];
    return authoritative.map((value,index)=>restoreFiscalFields(value,values[index],locked,path+'.'+index));
  }
  if(authoritative&&typeof authoritative==='object'){
    const result={...asObject(edits)};
    for(const [key,value] of Object.entries(authoritative))
      result[key]=restoreFiscalFields(value,result[key],locked,path?path+'.'+key:key);
    return result;
  }
  if(authoritative===undefined||authoritative===null||authoritative==='')return edits??authoritative;
  locked.push(path);
  return authoritative;
}
function draftPayload(type:string,source:ObjectData,input:unknown,preview=false,referenceIssueDate?:string,debitReplacement=false) {
  const [,schema]=documents[type]!, keys=Object.keys(properties(contract[schema]));
  const edits=picked(input,keys.filter(key=>!serverFields.includes(key)));
  const base=basePayload(type,source,referenceIssueDate),lockedFields:string[]=[];
  const copy=structuredClone(edits);
  if(type==='03'&&base.referencia&&!referenceIssueDate){
    for(const [index] of base.referencia.entries()){
      const reference=copy.referencia?.[index];
      if(reference&&typeof reference==='object')delete reference.fechaEmision;
      lockedFields.push(`referencia.${index}.fechaEmision`);
    }
  }
  if(type==='03'&&preview&&input===source.draft&&copy.referencia?.[0]?.codigo==='01'&&copy.referencia[0].razon==='Ajuste de comprobante electrónico'){
    delete copy.referencia[0].codigo;
    delete copy.referencia[0].razon;
  }
  const payload=type==='03'?restoreFiscalFields(base,copy,lockedFields):{...base,...copy};
  if(debitReplacement&&base.referencia?.[0]){
    const [original]=base.referencia;
    const [first,...additional]=Array.isArray(payload.referencia)?payload.referencia:[];
    payload.referencia=[{...asObject(first),...picked(original,['tipoDocumento','numero']),fechaEmision:referenceIssueDate},...additional];
    lockedFields.push('referencia.0.tipoDocumento','referencia.0.numero','referencia.0.fechaEmision');
  }
  if(fiscalInvoiceTypes.has(type))delete payload.exchangeRate;
  if(preview&&base.receptor&&payload.receptor)payload.receptor={...base.receptor,...payload.receptor};
  if(edits.condicionVenta&&!['02','10'].includes(payload.condicionVenta)&&!Object.hasOwn(edits,'plazoCredito'))delete payload.plazoCredito;
  // FacturaenCR accepts a header alias for the same receiver field used by the nested schema.
  if(payload.codigoActividadReceptor&&payload.receptor){
    if(!lockedFields.includes('receptor.codigoActividad'))payload.receptor.codigoActividad=payload.codigoActividadReceptor;
    delete payload.codigoActividadReceptor;
  }
  if(type==='08')fillPurchaseDraft(payload,base,preview);
  if(type==='08'&&['05','06'].includes(payload.receptor?.tipoIdentificacion))delete payload.receptor.codigoActividad;
  if(preview&&Array.isArray(edits.detalle)&&Array.isArray(base.detalle)&&edits.detalle.length===base.detalle.length){
    // Older drafts may predate the fiscal mapping. Reuse it only for the matching ledger line.
    for(const [index,line] of payload.detalle.entries()){
      const original=base.detalle[index];
      if(line&&!Object.hasOwn(line,'impuesto')&&original.impuesto&&line.detalle===original.detalle&&
        line.cantidad===original.cantidad&&line.precioUnitario===original.precioUnitario)line.impuesto=original.impuesto;
    }
  }
  if(receiverMessageTypes.has(type))payload.mensaje=type;
  if(type==='03'&&Array.isArray(payload.referencia)){
    for(const reference of payload.referencia){
      if(typeof reference?.codigo!=='string'||!Object.hasOwn(creditReferenceCodeNames,reference.codigo))continue;
      if(reference.razon!=null&&(typeof reference.razon!=='string'||reference.razon.trim()))continue;
      const other=reference.codigo==='99'&&typeof reference.codigoReferenciaOTRO==='string'
        ?reference.codigoReferenciaOTRO.trim():'';
      reference.razon=other||creditReferenceCodeNames[reference.codigo];
    }
  }
  const exemptionIssues=applyCustomerExemptions(type,source,payload);
  return {payload,exemptionIssues,lockedFields};
}

async function sendReceiverMessageReplacement(config:Parameters<typeof provider>[0], route:string,payload:ObjectData,
  attemptId:string,issued:ObjectData) {
  const first=await provider(config,route,'POST',payload,attemptId);
  if(first.status!==409)return first;
  const conflict=await first.clone().json().catch(()=>null);
  const existing=conflict?.existing;
  if(conflict?.error!=='mr_already_sent'||!existing||
     ((existing.documentId??existing.id)!==issued.providerId&&existing.clave!==issued.clave)||
     (existing.status&&existing.status!=='rejected'))return first;
  return provider(config,route,'POST',{...payload,allowResend:true},attemptId+'-correction');
}
function prefixErrors(type:string,source:ObjectData,payload:ObjectData,fiscalExchange?:FiscalExchange) {
  const issues=[...validateSchema(contract[documents[type]![1]],payload,'Comprobante'),...validateAppliedExemptions(type,source,payload)];
  if(!payload.emisorLegalId)issues.push('Configure la cédula del emisor en la ficha de la sociedad.');
  if(payload.currency&&payload.currency!==source.currency)issues.push('La moneda debe coincidir con la transacción de Gentia.');
  if(fiscalExchange?.issue)issues.push(fiscalExchange.issue);
  else if(payload.currency&&payload.currency!=='CRC'&&!(payload.exchangeRate>0))issues.push('Indique el tipo de cambio del comprobante a colones.');
  if(['02','10'].includes(payload.condicionVenta)&&!(typeof payload.plazoCredito==='string'&&/^\d{1,5}$/.test(payload.plazoCredito)&&Number(payload.plazoCredito)>0))issues.push('Indique el plazo de crédito en días.');
  if(Array.isArray(payload.medioPago)){
    const methods=payload.medioPago;
    if(methods.some((item:any)=>item==='99'||(item?.tipo==='99'&&!item.otros)))issues.push('Describa el medio de pago 99.');
    if(methods.length>1&&methods.some((item:any)=>typeof item?.monto!=='number'))issues.push('Indique el importe de cada medio de pago.');
    if(type==='03'&&methods.length>1&&methods.every((item:any)=>Number.isFinite(item?.monto))&&
      Math.abs(methods.reduce((sum:number,item:any)=>sum+item.monto,0)-Number(source.total))>.005)
      issues.push('La suma de los medios de pago debe coincidir con el total de la nota de crédito.');
  }
  if(type==='03'&&payload.condicionVenta==='01'&&!payload.medioPago?.length)issues.push('Indique el medio de pago para la nota de contado.');
  if(payload.condicionVenta==='99'&&!payload.condicionVentaOtros)issues.push('Describa la otra condición de venta.');
  if(receiverMessageTypes.has(type)) {
    if(type!=='05'&&!payload.detalleMensaje)issues.push('Indique el motivo para una respuesta parcial o rechazo.');
    if(type==='06'){
      if(payload.montoTotalImpuesto===undefined||payload.montoTotalDeGastoAplicable===undefined)issues.push('Indique el impuesto original y el gasto aplicable.');
      if(Number(payload.montoTotalDeGastoAplicable)>Number(payload.totalFactura))issues.push('El gasto aplicable no puede superar el total del comprobante.');
      if(Math.abs(Number(payload.montoTotalImpuesto??0)-Number(payload.montoTotalImpuestoAcreditar??0)-Number(payload.montoTotalImpuestoAplicarGastoCosto??0))>.005)
        issues.push('La suma del IVA acreditable y el IVA aplicado a gasto debe coincidir con el impuesto original.');
    }
    if(type==='07'&&payload.montoTotalImpuesto!==undefined)issues.push('El mensaje de rechazo no puede incluir el total de impuesto.');
    if(Number(payload.totalFactura)!==Number(source.total))issues.push('El total debe coincidir con la factura registrada.');
    if(typeof payload.claveOriginal==='string'&&
       payload.claveOriginal.slice(9,21).toUpperCase()!==normalizeCrIdentification(payload.emisor?.numeroIdentificacion).padStart(12,'0'))
      issues.push('La identificación del proveedor no coincide con la clave original.');
    if(fiscalKeyPattern.test(payload.claveOriginal??'')&&Number.isFinite(Date.parse(payload.fechaEmisionDoc))){
      const [year,month,day]=fechaCostaRica(payload.fechaEmisionDoc).split('-');
      if(payload.claveOriginal.slice(3,9)!==day!+month!+year!.slice(-2))
        issues.push('La fecha del comprobante original debe coincidir con la fecha que figura en su clave fiscal.');
    }
    const supplier=normalizeCrIdentification(source.party?.numeroIdentificacion);
    if(supplier&&supplier!==normalizeCrIdentification(payload.emisor?.numeroIdentificacion))
      issues.push('La identificación del emisor debe coincidir con la del proveedor registrado en Gentia.');
  } else if(Array.isArray(payload.detalle)) {
    if(type!=='10'&&payload.detalle.length!==source.lines.length)issues.push('El detalle debe coincidir con las líneas registradas en Gentia.');
    payload.detalle.forEach((line:ObjectData,index:number)=>{
      if(!line||typeof line!=='object')return;
      const original=source.lines[index];
      if(type!=='10'&&original) {
        if(Number(line.cantidad)!==Number(original.cantidad)||Number(line.precioUnitario)!==Number(original.precioUnitario))
          issues.push('Línea '+(index+1)+': la cantidad y precio deben coincidir con Gentia.');
        const taxes=Array.isArray(line.impuesto)?line.impuesto:[];
        if(original.crTaxSnapshot?.authorization&&!taxes.some((tax:ObjectData)=>tax?.codigo==='01'&&tax.exoneracion))
          issues.push('Línea '+(index+1)+': conserve la exoneración de IVA registrada en la factura.');
        if(!taxes.some((tax:ObjectData)=>['01','07','08'].includes(tax?.codigo)))issues.push('Línea '+(index+1)+': indique un impuesto de la familia IVA, incluso si está exenta.');
        for(const tax of taxes){
          if(tax?.codigo!=='01')continue;
          if(!Object.hasOwn(vatRates,tax.codigoTarifa)||tax.tarifa!==vatRates[tax.codigoTarifa])
            issues.push('Línea '+(index+1)+': la tarifa de IVA debe coincidir con el código de tarifa de Hacienda.');
        }
        const taxTotal=taxes.reduce((sum:number,tax:ObjectData)=>sum+Number(tax?.monto??0)-Number(tax?.exoneracion?.montoExoneracion??0),0);
        if(Math.abs(taxTotal-Number(original.impuestoERP??0))>.005)issues.push('Línea '+(index+1)+': el impuesto neto debe coincidir con Gentia. Revise el impuesto registrado y los puntos exonerados.');
      }
    });
    if(type!=='10'){
      const total=payload.detalle.reduce((sum:number,line:ObjectData)=>{
        const gross=Number(line?.cantidad)*Number(line?.precioUnitario);
        const discounts=(Array.isArray(line?.descuento)?line.descuento:[]).reduce((amount:number,item:ObjectData)=>amount+Number(item?.montoDescuento??0),0);
        const taxes=(Array.isArray(line?.impuesto)?line.impuesto:[]).reduce((amount:number,item:ObjectData)=>amount+Number(item?.monto??0)-Number(item?.exoneracion?.montoExoneracion??0),0);
        return sum+gross-discounts+taxes;
      },0)+(Array.isArray(payload.otrosCargos)?payload.otrosCargos:[]).reduce((sum:number,item:ObjectData)=>sum+Number(item?.montoCargo??0),0)-Number(payload.totalIVADevuelto??0);
      if(!Number.isFinite(total)||Math.abs(total-Number(source.total))>.01)issues.push('Las líneas, impuestos, descuentos y cargos deben cuadrar con el total de Gentia.');
    }
    if(type==='10') {
      const applied=(source.related??[]).reduce((sum:number,r:ObjectData)=>sum+Number(r.amount),0);
      const subtotal=payload.detalle.reduce((sum:number,l:ObjectData)=>sum+Number(l?.subtotal??0)+(Array.isArray(l?.impuesto)?l.impuesto:[]).reduce((tax:number,item:ObjectData)=>tax+Number(item?.monto??0),0),0);
      if(!(applied>0)||Math.abs(subtotal-applied)>.005)issues.push('El detalle debe sumar el importe aplicado a facturas.');
    }
  }
  if(type==='08'){
    issues.push(...purchaseReferenceIssues(payload));
    const supplier=payload.receptor;
    const sourceIdentification=normalizeCrIdentification(source.party?.numeroIdentificacion);
    if(sourceIdentification&&sourceIdentification!==normalizeCrIdentification(supplier?.numeroIdentificacion))
      issues.push('La identificación debe coincidir con la del proveedor registrado para la compra.');
    const references=Array.isArray(payload.referencia)?payload.referencia:[];
    if(String(supplier?.nombre??'').trim().length<5)issues.push('Indique el nombre fiscal del proveedor con al menos cinco caracteres.');
    if(supplier?.tipoIdentificacion==='05'&&
      (String(supplier.otrasSenasExtranjero??'').trim().length<5||!references.some((ref:ObjectData)=>ref?.tipoDocumento==='16')))
      issues.push('Indique la dirección en el exterior y la referencia al comprobante del proveedor no domiciliado (tipo 16).');
    if(supplier?.tipoIdentificacion==='06'&&payload.condicionVenta!=='13')
      issues.push('Seleccione la condición 13 para una compra de bienes usados a un proveedor no contribuyente.');
    if(!['05','06'].includes(supplier?.tipoIdentificacion)&&!supplier?.codigoActividad)
      issues.push('Indique la actividad económica del proveedor de la factura de compra.');
  }
  if(type==='09'&&Array.isArray(payload.detalle)&&payload.detalle.some((line:ObjectData)=>
    !Array.isArray(line?.impuesto)||!line.impuesto.some((tax:ObjectData)=>tax?.codigo==='01'&&tax.codigoTarifa==='10')||
    line.impuesto.some((tax:ObjectData)=>tax?.codigo==='01'&&(tax.codigoTarifa!=='10'||Number(tax.monto??0)!==0))))
    issues.push('Use el código de tarifa IVA 10 (exento) para las líneas de la factura de exportación.');
  return [...new Set(issues)].slice(0,60);
}
async function checkExonet(config:Credentials,payload:ObjectData) {
  const groups=new Map<string,{authorization:ObjectData;cabys:Set<string>;points:number}>();
  for(const line of Array.isArray(payload.detalle)?payload.detalle:[])for(const tax of Array.isArray(line?.impuesto)?line.impuesto:[]){
    const authorization=tax?.exoneracion;
    if(!['04','11'].includes(authorization?.tipoDocumento))continue;
    const number=authorization.numeroDocumento as string;
    const group=groups.get(number)??{authorization,cabys:new Set<string>(),points:0};
    if(line.codigoCabys)group.cabys.add(line.codigoCabys);
    group.points=Math.max(group.points,authorization.tarifaExonerada);
    groups.set(number,group);
  }
  const issues:string[]=[];
  for(const [number,{authorization,cabys,points}] of groups){
    const query=cabys.size?'?'+new URLSearchParams({cabys:[...cabys].join(',')}):'';
    const reply=await provider(config,'/exoneraciones/'+encodeURIComponent(number)+query);
    if(!reply.ok){issues.push('No se pudo consultar la autorización '+number+' en EXONET.');continue;}
    const result=await reply.json();
    const recipient=String(payload.receptor?.numeroIdentificacion??'').replace(/[\s-]/g,'');
    const date=String(authorization.fechaEmision).slice(0,10);
    if(!result.encontrado||!result.vigente)issues.push('La autorización '+number+' no figura vigente en EXONET.');
    else if(String(result.identificacionBeneficiario??'').replace(/[\s-]/g,'')!==recipient||
      result.tipoDocumento!==authorization.tipoDocumento||String(result.fechaEmision??'').slice(0,10)!==date||
      result.nombreInstitucion!==authorization.nombreInstitucion||!(points<=Number(result.tarifaExonerada)))
      issues.push('La autorización '+number+' no coincide con el beneficiario, la fecha, la institución, el tipo o la tarifa registrada en EXONET.');
    else if(result.poseeCabys&&[...cabys].some(code=>!result.cabysConsultados?.some((row:ObjectData)=>row.cabys===code&&row.cubierto===true)))
      issues.push('La autorización '+number+' no cubre todos los CABYS de las líneas exoneradas.');
  }
  return issues;
}
function validateToken(source:ObjectData,type:string,payload:ObjectData,expiry:number,replaceId?:string) {
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!key)fail(503,'No está disponible la firma de validación de Gentia.');
  const signed=[source.subsidiary_id,source.actor,source.kind,source.id,source.revision,type,payload,expiry];
  if(replaceId)signed.push(replaceId);
  return createHmac('sha256',key).update(JSON.stringify(signed)).digest('hex');
}
function canonical(value:any):any {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}
const allowedStates=new Set(['queued','processing','pending','signing','polling','accepted','rejected','error','sent','received']);
function fiscalRejection(value:unknown) {
  const entries=asObject(value).codigos;
  if(!Array.isArray(entries))return undefined;
  const codigos=entries.slice(0,25).flatMap(entry=>{
    const item=asObject(entry);
    const codigo=String(item.codigo??'').trim();
    if(!/^-?\d{1,6}$/.test(codigo))return [];
    const detail=Object.fromEntries(['mensajeHacienda','explicacion','comoArreglarlo']
      .filter(key=>typeof item[key]==='string').map(key=>[key,item[key].slice(0,1000)]));
    return [{...detail,codigo,bloqueaPorSiSolo:item.bloqueaPorSiSolo!==false}];
  });
  return codigos.length?{codigos}:undefined;
}
export async function electronicInvoicing(auth:string,action:string,input:ObjectData) {
  if(!/^Bearer\s+\S+$/i.test(auth??''))fail(401,'Inicie sesión en Gentia.');
  const kind=String(input.kind??'');
  if(action==='availability')return context(auth,'availability');
  if(action==='company')return context(auth,'company');
  if(action==='profiles')return context(auth,'profiles',kind,input.id===undefined?undefined:id(input.id));
  if(action==='profile-save')return context(auth,'profile-save',kind,id(input.id),profileData(kind,input.data));
  if(action==='taxpayer-lookup'){
    if(!['company','customer','supplier'].includes(kind))fail(400,'Seleccione una sociedad, un cliente o un proveedor.');
    const record=id(input.id);
    const rows=await context(auth,'profiles',kind,record);
    const row=Array.isArray(rows)?rows.find(item=>Number(item.id)===record):null;
    if(!row)fail(403,'El registro no está disponible para la sociedad activa.');
    const saved=normalizeCrIdentification(row.data?.[kind==='company'?'emisorLegalId':'numeroIdentificacion']??row.identification);
    if(normalizeCrIdentification(input.identification)!==saved)
      fail(409,'Guarde la identificación en la ficha fiscal antes de consultar Hacienda.');
    return lookupCrTaxpayer(saved);
  }
  if(action==='connection') {
    const company=await context(auth,'company');
    return connection(await credentials(company.id),company.data?.emisorLegalId??company.identification);
  }
  if(action==='sources'){
    const type=input.type===undefined?undefined:String(input.type);
    if(type!==undefined&&documents[type]?.[2]!==kind)fail(400,'Tipo de comprobante incompatible con la transacción.');
    return context(auth,action,kind,undefined,{type});
  }
  if(action==='list'||action==='catalog-status')return context(auth,action,kind);
  if(action==='transaction-status')return transactionDocuments(auth,kind,id(input.id));
  if(['status','pdf','xml','xml-respuesta'].includes(action)) {
    const record=await context(auth,'document',kind,undefined,{id:input.id});
    if(!record||!providerIdPattern.test(record.providerId))fail(404,'Comprobante no disponible.');
    const route='/documents/'+encodeURIComponent(record.providerId);
    const config=requiredCredentials(await credentials(record.sid));
    const file=action==='status'?undefined:await providerDocument(config,route+'/'+action);
    const reply=file?file.reply:await provider(config,route);
    if(!reply.ok){cancelBinaryResponse(reply);fail(reply.status===409?409:502,'El comprobante o archivo aún no está disponible en FacturaenCR.');}
    if(action==='status') {
      const detail=await reply.json();
      const state=String(detail.status??'');
      if(!allowedStates.has(state))fail(502,'FacturaenCR devolvió un estado de comprobante desconocido.');
      const haciendaStatus=typeof detail.haciendaStatus==='string'?detail.haciendaStatus.slice(0,100):null;
      const haciendaMessage=typeof detail.haciendaMessage==='string'?detail.haciendaMessage.slice(0,2000):null;
      const saved=await db('gentia_fe_cr_record_hacienda',{p_id:input.id,p_state:state,p_status:haciendaStatus,p_message:haciendaMessage})??
        {state,haciendaStatus,haciendaMessage};
      return {...saved,rechazo:fiscalRejection(detail.rechazo)};
    }
    const mime=action==='pdf'?'application/pdf':'application/xml';
    if(!(reply.headers.get('content-type')??'').startsWith(mime)){cancelBinaryResponse(reply);fail(502,'El proveedor devolvió un formato inesperado.');}
    const data=await providerDocumentBytes(reply,file!.signal);
    return {mime,data,name:'comprobante-'+String(input.id)+'.'+(action==='pdf'?'pdf':'xml')};
  }

  const type=String(input.type??''), doc=documents[type];
  if(!doc||doc[2]!==kind)fail(400,'Tipo de comprobante incompatible con la transacción.');
  const replaceId=input.replaceId===undefined?undefined:String(input.replaceId);
  if(replaceId!==undefined&&!fiscalIdPattern.test(replaceId))fail(400,'Seleccione un comprobante rechazado que pueda corregirse.');
  const source=await context(auth,action==='preview'&&!replaceId?'source':'emit',kind,id(input.id),{type});
  const previewData={number:source.number,date:source.date,total:source.total,currency:source.currency,
    saleTerms:source.saleTerms,fields:properties(contract[doc[1]]),
    ...(type==='03'?{referenceCodeNames:creditReferenceCodeNames}:type==='08'?{referenceCodeNames:purchaseReferenceCodes,referenceDocumentNames:purchaseReferenceDocuments}:{}),
    purchaseDefaults:source.purchaseDefaults};
  const issued=source.issuedDocument??source.issuedCredit;
  const issuedType=issued?.type??type;
  const replaceable=documents[issuedType]?.[2]===kind&&issued?.state==='rejected'&&fiscalIdPattern.test(issued.id)&&
    providerIdPattern.test(issued.providerId??'')&&fiscalKeyPattern.test(issued.clave??'');
  if(replaceId&&(!replaceable||issued.id!==replaceId||issuedType!==type))
    fail(409,'El rechazo seleccionado dejó de estar disponible para este tipo de comprobante. Consulte Comprobantes.');
  if(issued&&!replaceId){
    if(action!=='preview')fail(409,'La transacción ya tiene un envío electrónico. Consúltelo en Comprobantes.');
    const {payload,providerId:_,...info}=issued;
    const issuedSchema=documents[issuedType]?.[1]??doc[1];
    return {...previewData,fields:properties(contract[issuedSchema]),payload,
      issuedDocument:{...info,type:issuedType,...(replaceable?{canReplace:true}:{})}};
  }
  const autofillNotices=type==='08'?await enrichPurchaseSource(source):[];
  if(['credit','debit'].includes(kind))source.originalFiscal=await transactionDocuments(auth,kind,source.id,true);
  const debitReplacement=Boolean(replaceId)&&type==='02';
  const usesOriginalReference=type==='03'||debitReplacement;
  const originalReference=usesOriginalReference?source.related?.find((item:ObjectData)=>item.key):undefined;
  const originalDetails=originalReference?await fiscalReferenceDetails(source.subsidiary_id,originalReference.key):undefined;
  const referenceIssueDate=originalDetails?.issueDate;
  const referenceIssue=replaceId&&usesOriginalReference&&!originalReference?'La nota debe conservar su referencia al comprobante original aceptado.':
    originalReference&&!referenceIssueDate?
      'No se pudo verificar en FacturaenCR la fecha y hora del comprobante original. Vuelva a cargar la nota e intente validar de nuevo.':undefined;
  const useStoredDraft=action==='preview'&&(type!=='03'||!Object.hasOwn(input,'payload'));
  const savedDraft=replaceId&&source.draft?.replacesFiscalId!==replaceId?issued.payload:source.draft;
  const prepared=draftPayload(type,source,useStoredDraft?savedDraft:input.payload,action==='preview',referenceIssueDate,debitReplacement);
  const messageReplacement=Boolean(replaceId)&&receiverMessageTypes.has(type);
  const missingMessageKey=messageReplacement&&!fiscalKeyPattern.test(issued.payload?.claveOriginal??'');
  if(messageReplacement){
    prepared.payload.claveOriginal=issued.payload?.claveOriginal;
    prepared.lockedFields.push('claveOriginal');
  }
  const payment=type==='10'&&action!=='draft-save'?await paymentReferences(source):undefined;
  if(payment){
    const receiver=picked(source.party,['tipoIdentificacion','numeroIdentificacion']);
    receiver.numeroIdentificacion=normalizeCrIdentification(receiver.numeroIdentificacion);
    prepared.payload.receptor=restoreFiscalFields(receiver,prepared.payload.receptor,prepared.lockedFields,'receptor');
    prepared.payload.condicionVenta=payment.condition;
    prepared.payload.referencia=payment.references;
    prepared.lockedFields.push('condicionVenta',...payment.references.flatMap((ref,index)=>
      Object.keys(ref).map(key=>`referencia.${index}.${key}`)));
  }
  const externalIssues=[...prepared.exemptionIssues,...(payment?.issues??[])];
  if(missingMessageKey)externalIssues.push('El mensaje rechazado debe estar vinculado a la clave del comprobante del proveedor.');
  const fiscalExchange=fiscalInvoiceTypes.has(type)&&action!=='draft-save'?await invoiceFiscalExchange(source,prepared.payload):undefined;
  if(fiscalExchange?.rate!==undefined)prepared.payload.exchangeRate=fiscalExchange.rate;
  const creditBalanceIssue=replaceId&&type==='03'&&originalDetails?.currency===source.currency&&
    originalDetails?.balance!==undefined&&Number(source.total)>originalDetails.balance+.005?
    'El importe de la nota supera el saldo fiscal disponible del comprobante original. Revise las notas aceptadas antes de sustituirla.':undefined;
  if(action==='preview')return {...previewData,autofillNotices,fiscalExchange,referenceIssue:referenceIssue??creditBalanceIssue,...prepared,exemptionIssues:externalIssues,
    ...(replaceId?{replacement:{id:replaceId,consecutivo:issued.consecutivo}}:{})};
  const payload=canonical(prepared.payload);
  if(action==='draft-save')return context(auth,'draft-save',kind,id(input.id),
    {type,payload:replaceId?{...payload,replacesFiscalId:replaceId}:payload,...(replaceId?{replaceId}:{})});
  const replacementIssue=replaceId&&Array.isArray(payload.referencia)&&payload.referencia.some((ref:ObjectData)=>ref?.codigo==='16')?
    'Quite la referencia con código 16. FacturaenCR agrega automáticamente la referencia al comprobante rechazado.':undefined;
  if(action==='validate') {
    const issues=[...externalIssues,...(referenceIssue?[referenceIssue]:prefixErrors(type,source,payload,fiscalExchange))];
    if(replacementIssue)issues.push(replacementIssue);
    if(creditBalanceIssue)issues.push(creditBalanceIssue);
    const validation={issues,fiscalExchange,...(prepared.lockedFields.length?{payload,lockedFields:prepared.lockedFields}:{})};
    if(issues.length)return validation;
    const parts=await credentials(source.subsidiary_id);
    const status=await connection(parts,payload.emisorLegalId);
    if(!status.active)return {...validation,issues:['Conexión: '+status.state]};
    const config=requiredCredentials(parts);
    const codes=[...new Set((Array.isArray(payload.detalle)?payload.detalle:[]).map((line:ObjectData)=>line.codigoCabys).filter(Boolean))];
    if(codes.length>150)return {...validation,issues:['El comprobante supera 150 códigos CABYS distintos.']};
    for(const code of codes) {
      const reply=await provider(config,'/catalogs/cabys?top=5&q='+encodeURIComponent(String(code)));
      if(!reply.ok)fail(502,'No se pudo validar CABYS en FacturaenCR.');
      const result=await reply.json();
      if(!result.items?.some((item:ObjectData)=>String(item.codigo)===code))issues.push('CABYS '+code+': no encontrado en el catálogo.');
    }
    issues.push(...await checkExonet(config,payload));
    const expiry=Date.now()+10*60000;
    return issues.length?validation:{...validation,expiry,token:validateToken(source,type,payload,expiry,replaceId)};
  }
  if(action!=='emit')fail(400,'Acción desconocida.');
  const issue=referenceIssue??replacementIssue??creditBalanceIssue;
  if(issue)fail(409,issue);
  const expiry=Number(input.expiry),token=String(input.token??'');
  if(!Number.isSafeInteger(expiry)||expiry<Date.now()||expiry>Date.now()+10*60000||!/^[a-f0-9]{64}$/.test(token)||
     !timingSafeEqual(Buffer.from(token,'hex'),Buffer.from(validateToken(source,type,payload,expiry,replaceId),'hex')))fail(409,'Los datos cambiaron o la validación venció. Valide nuevamente.');
  if(externalIssues.length||prefixErrors(type,source,payload,fiscalExchange).length)fail(409,'La transacción cambió. Valide nuevamente.');
  const parts=await credentials(source.subsidiary_id);
  const status=await connection(parts,payload.emisorLegalId);
  if(!status.active)fail(409,status.state);
  const config=requiredCredentials(parts);
  if(messageReplacement){
    const response=await provider(config,'/documents/'+encodeURIComponent(issued.providerId));
    if(!response.ok)fail(502,'No se pudo confirmar en FacturaenCR el rechazo del mensaje anterior.');
    const prior=await response.json().catch(()=>null);
    if(prior?.environment!=='sandbox'||prior.status!=='rejected'||prior.clave!==issued.clave)
      fail(409,'El mensaje anterior cambió de estado. Consulte Comprobantes antes de generar otro.');
  }
  const reserve={sid:source.subsidiary_id,kind,sourceId:source.id,revision:source.revision,type,number:source.number,payload,actor:source.actor};
  const trackAttempt=replaceId?trackReplacement:track;
  const attempt=await trackAttempt('reserve',replaceId?{...reserve,replaceId}:reserve);
  if(!attempt)fail(409,'La transacción cambió o ya tiene un envío. Revise el listado y vuelva a validar los datos.');
  let sent;
  const route=replaceId&&!messageReplacement?'/documents/'+encodeURIComponent(issued.providerId)+'/reemitir':'/documents/'+doc[0];
  try {
    sent=messageReplacement?await sendReceiverMessageReplacement(config,route,payload,attempt.id,issued):
      await provider(config,route,'POST',payload,attempt.id);
  }
  catch {await track('settle',{id:attempt.id,state:'unknown'});fail(502,'El proveedor no confirmó el envío. Revise su estado antes de volver a emitir.');}
  const result=await sent.json().catch(()=>null);
  if(sent.status!==202||!result?.documentId||result.environment!=='sandbox'||
    (replaceId&&(!providerIdPattern.test(result.documentId)||result.documentId===issued.providerId||!fiscalKeyPattern.test(result.clave??'')||result.clave===issued.clave||
      typeof result.consecutivo!=='string'||!/^\d{10}[0-9A-Za-z]{10}$/.test(result.consecutivo)||result.consecutivo.slice(8,10)!==type||result.consecutivo===issued.consecutivo))) {
    if(messageReplacement&&sent.status===409&&result?.error==='mr_already_sent'){
      await trackAttempt('discard',{id:attempt.id});
      fail(409,'FacturaenCR ya tiene un mensaje para esta factura. Consulte el estado del mensaje anterior antes de volver a enviar.');
    }
    if([400,401,403,413,422,429].includes(sent.status)) {
      await trackAttempt('discard',{id:attempt.id});
      const errorCode=result?.error??result?.code;
      const code=/^[a-z0-9_]{1,90}$/i.test(errorCode??'')?' ('+errorCode+')':'';
      fail(422,'FacturaenCR rechazó la solicitud'+code+'. Revise los datos y valide nuevamente.');
    }
    await track('settle',{id:attempt.id,state:'unknown'});
    fail(502,'El proveedor no confirmó el envío. Revise su estado antes de volver a emitir.');
  }
  await track('settle',{id:attempt.id,providerId:result.documentId,clave:result.clave,consecutivo:result.consecutivo,
    state:allowedStates.has(result.status)?result.status:'queued'});
  return {id:attempt.id,clave:result.clave,consecutivo:result.consecutivo,state:result.status};
}

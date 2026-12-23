import {fetchSupabase,getSupabaseConfig} from '../../core/database/supabase.client.js';
import {validateDominicanFiscal,validateDominicanSettlement,type DominicanFiscalRecord,type DominicanFiscalSettlement} from './dominican-fiscal.js';
export async function dominicanFiscalAction(authorization:string, action:string, input:Record<string,unknown>) {
  if(!/^Bearer\s+\S+$/i.test(authorization||''))throw Object.assign(Error('Debe iniciar sesión.'),{status:401});
  if(!['get','save'].includes(action)||!['purchase','sale','purchase-credit','purchase-debit','sale-credit','sale-debit','supplier-payment','customer-payment'].includes(String(input.kind))||!Number.isSafeInteger(input.id)||Number(input.id)<=0)throw Object.assign(Error('Documento fiscal inválido.'),{status:400});
  if(input.invoiceId!==undefined&&(!Number.isSafeInteger(input.invoiceId)||Number(input.invoiceId)<0))throw Object.assign(Error('Factura aplicada inválida.'),{status:400});
  if(action==='save'&&(!Number.isSafeInteger(input.version)||Number(input.version)<0))throw Object.assign(Error('Recargue los datos fiscales antes de guardar.'),{status:400});
  if(action==='save') {
    const value=input.data;
    if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(Error('Datos fiscales inválidos.'),{status:400});
    let issues:string[];
    try{issues=String(input.kind).endsWith('payment')?validateDominicanSettlement(value as DominicanFiscalSettlement,input.kind==='supplier-payment'?'606':'607'):validateDominicanFiscal(value as DominicanFiscalRecord);}catch{issues=['Complete todos los campos fiscales.'];}
    if(issues.length)throw Object.assign(Error(issues.join(' ')),{status:400});
    if(!String(input.kind).endsWith('payment')&&(value as DominicanFiscalRecord).format!==(String(input.kind).startsWith('purchase')?'606':'607'))throw Object.assign(Error('Formato incompatible con el documento.'),{status:400});
  }
  const config=getSupabaseConfig();if(!config)throw Error('Supabase no está configurado.');
  const response=await fetchSupabase(new URL('/rest/v1/rpc/dominican_fiscal_capture',config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify({p_action:action,p_kind:input.kind,p_id:input.id,p_data:input.data??null,p_version:input.version??null,p_related:input.invoiceId??0})});
  const result=await response.json();
  if(!response.ok)throw Object.assign(Error(result.message||'No fue posible guardar los datos fiscales.'),{status:result.code==='42501'?403:result.code==='40001'?409:400});
  return result;
}

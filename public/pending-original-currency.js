export const pendingMoney=(value,code)=>`${code} ${Number(value||0).toLocaleString('es-CR',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
export function pendingCurrencyGroups(rows){
 const groups=new Map();for(const row of rows){const code=row.originalCurrencyCode||'—';if(!groups.has(code))groups.set(code,{currencyCode:code,initial:0,reversed:0,balance:0,currentBalance:0,priorBalance:0});const group=groups.get(code);for(const key of['initial','reversed','balance'])group[key]+=Number(row[key]||0);group[String(row.periodType||row.period_type||'ACTUAL')==='ANTERIOR'?'priorBalance':'currentBalance']+=Number(row.balance||0);}
 return[...groups.values()].sort((a,b)=>a.currencyCode.localeCompare(b.currencyCode));
}
export function pendingInvoiceInCurrency(invoice,original){return !original?invoice:{...invoice,subtotal:invoice.subtotalInOriginal,applied:invoice.appliedInOriginal,available:invoice.availableInOriginal};}
export function pendingLocalEquivalent(value,snapshot){const amount=Number(value);return amount===Number(snapshot.balanceOriginal)?Number(snapshot.balanceLocal):Math.round(amount*Number(snapshot.historicalExchangeRate)*1e6)/1e6;}

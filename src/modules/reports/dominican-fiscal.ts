/** Fiscal capture contract. Amounts are integer centavos in DOP. */
export type DominicanFiscalRecord = {
  format: '606' | '607';
  identityType: 0 | 1 | 2 | 3;
  identity: string;
  ncf: string;
  modifiedNcf?: string;
  documentDate: string;
  category: number;
  goods: number;
  services: number;
  itbis: number;
  itbisCost: number;
  itbisProportional: number;
  selectiveTax: number;
  otherTax: number;
  legalTip: number;
  purchasePaymentMethod?: number;
  withholdingDate?: string;
  withheldItbis?: number;
  withheldIsr?: number;
  isrType?: number;
  saleMethods?: Partial<Record<'cash' | 'bank' | 'card' | 'credit' | 'voucher' | 'barter' | 'other', number>>;
};

/** Separate events preserve payments/withholdings occurring after invoice month. */
export type DominicanFiscalSettlement = {
  sourceId: string;
  eventId: string;
  date: string;
  amount: number;
  itbisWithheld: number;
  isrWithheld: number;
  isrType?: number;
  paymentMethod?: number;
};

const ncfPattern = /^(?:B\d{10}|E\d{12})$/;
const methods = new Set(['cash','bank','card','credit','voucher','barter','other']);
/** Caller must resolve country from the authorized subsidiary, never request data. */
export function requiresDominicanFiscalCapture(subsidiaryCountryCode: string | null | undefined): boolean {
  return subsidiaryCountryCode?.trim().toUpperCase() === 'DO';
}

export function validateSubsidiaryDominicanFiscal(countryCode: string | null | undefined, record?: DominicanFiscalRecord): string[] {
  if (!requiresDominicanFiscalCapture(countryCode)) return record ? ['La captura fiscal dominicana solo aplica a subsidiarias de República Dominicana.'] : [];
  return record ? validateDominicanFiscal(record) : ['Complete los datos fiscales de República Dominicana.'];
}
function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
function money(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Returns capture issues; does not certify DGII acceptance or taxpayer eligibility. */
export function validateDominicanFiscal(record: DominicanFiscalRecord): string[] {
  const issues: string[] = [];
  if (!['606','607'].includes(record.format)) issues.push('Formato inválido.');
  const base=record.goods+record.services,total=base+record.itbis+record.selectiveTax+record.otherTax+record.legalTip;
  const anonymousConsumption = record.format==='607' && record.identityType===0 && record.identity==='' && (((record.ncf?.startsWith('B02')||record.modifiedNcf?.startsWith('B02'))&&base<25000000)||((record.ncf?.startsWith('E32')||record.modifiedNcf?.startsWith('E32'))&&total<25000000));
  if (![1,2,3].includes(record.identityType) && !anonymousConsumption) issues.push('Tipo de identificación inválido.');
  if (record.identityType === 1 && !/^\d{9}$/.test(record.identity)) issues.push('El RNC debe contener 9 dígitos.');
  if (record.identityType === 2 && !/^\d{11}$/.test(record.identity)) issues.push('La cédula debe contener 11 dígitos.');
  if (record.identityType === 3 && !record.identity.trim()) issues.push('Indique el pasaporte o identificación tributaria.');
  if (!ncfPattern.test(record.ncf)) issues.push('NCF/e-NCF inválido.');
  if (record.modifiedNcf && !ncfPattern.test(record.modifiedNcf)) issues.push('Comprobante modificado inválido.');
  if (record.modifiedNcf === record.ncf) issues.push('El comprobante no puede modificarse a sí mismo.');
  if (!validDate(record.documentDate)) issues.push('Fecha de comprobante inválida.');
  const maxCategory = record.format === '606' ? 11 : 6;
  if (!Number.isInteger(record.category) || record.category < 1 || record.category > maxCategory) issues.push('Categoría fiscal inválida.');
  const amounts = [record.goods,record.services,record.itbis,record.itbisCost,record.itbisProportional,record.selectiveTax,record.otherTax,record.legalTip];
  if (!amounts.every(money)) issues.push('Los importes deben ser centavos enteros no negativos.');
  if (record.itbisCost > record.itbis) issues.push('El ITBIS al costo supera el facturado.');
  if (record.itbisProportional > record.itbis) issues.push('El ITBIS proporcional supera el facturado.');
  if ([record.withheldItbis,record.withheldIsr].some(value=>value!==undefined&&!money(value))) issues.push('Retenciones del comprobante inválidas.');
  if ((record.withheldItbis||0)+(record.withheldIsr||0)>0 && !validDate(record.withholdingDate||'')) issues.push('Indique la fecha de retención del comprobante.');
  if((record.withheldIsr||0)>0&&(!Number.isInteger(record.isrType)||record.isrType!<1||record.isrType!>9))issues.push('Indique el tipo de retención ISR del comprobante.');
  if (record.format === '606' && (!Number.isInteger(record.purchasePaymentMethod) || record.purchasePaymentMethod! < 1 || record.purchasePaymentMethod! > 7)) issues.push('Seleccione la forma de pago de compras.');
  if (record.format === '607') {
    const entries = Object.entries(record.saleMethods ?? {});
    if (entries.some(([key,value]) => !methods.has(key) || !money(value))) issues.push('Distribución de formas de venta inválida.');
    const total = record.goods + record.services + record.itbis + record.selectiveTax + record.otherTax + record.legalTip;
    if (entries.reduce((sum,[,value]) => sum + (value ?? 0),0) !== total) issues.push('Las formas de venta deben sumar el total con impuestos.');
  }
  return issues;
}

export function validateDominicanSettlement(event: DominicanFiscalSettlement, format: '606' | '607'): string[] {
  const issues: string[] = [];
  if (!event.sourceId.trim() || !event.eventId.trim()) issues.push('Identifique el comprobante y el evento.');
  if (!validDate(event.date)) issues.push('Fecha de pago o retención inválida.');
  if (![event.amount,event.itbisWithheld,event.isrWithheld].every(money)) issues.push('Importes de liquidación inválidos.');
  if (format === '606' && event.isrWithheld > 0 && (!Number.isInteger(event.isrType) || event.isrType! < 1 || event.isrType! > 9)) issues.push('Indique el tipo de retención ISR.');
  if(event.paymentMethod!==undefined&&(!Number.isInteger(event.paymentMethod)||event.paymentMethod<1||event.paymentMethod>7)) issues.push('Forma de pago inválida.');
  return issues;
}

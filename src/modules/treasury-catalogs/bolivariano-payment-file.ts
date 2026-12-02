import type { BatchDetail, GeneratedBankFile } from './payment-batches.service.js';

export const BOLIVARIANO_STRATEGY = 'BOLIVARIANO_EC_SAT_VIGENTE';
type BankSettings = { companyCode: string; filePrefix: string; subCompanyCode?: string; paymentReason?: string; rucType?: string; extendedCodesConfirmed: boolean };
function fail(message: string): never { throw Object.assign(new Error(message), { status: 400 }); }
const ascii = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
const alpha = (value: unknown, width: number, required = true) => {
  const text = ascii(value);
  if (required && !text) fail('Complete el nombre y el concepto del beneficiario.');
  return text.slice(0, width).padEnd(width, ' ');
};
const identifier = (value: unknown, width: number, field: string) => {
  const text = String(value ?? '').trim();
  if (!/^[A-Za-z0-9 /_-]+$/.test(text) || text.length > width) fail(`Revise ${field}: no puede superar ${width} caracteres.`);
  return text.padEnd(width, ' ');
};
export function bolivarianoCents(value: unknown): string {
  const match = String(value ?? '').match(/^(0|[1-9]\d{0,12})(?:\.(\d{1,2})0*)?$/);
  if (!match) fail('Banco Bolivariano requiere importes positivos de hasta 13 enteros y dos decimales, sin redondeos.');
  const cents = BigInt(match![1]) * 100n + BigInt((match![2] || '').padEnd(2, '0'));
  if (cents <= 0n || cents > 999999999999999n) fail('El importe no corresponde al rango permitido por Banco Bolivariano.');
  return cents.toString().padStart(15, '0');
}
export function buildBolivarianoPaymentFile(detail: BatchDetail): GeneratedBankFile {
  const header = detail.header, settings = header.structureDefinition?.bankSettings as BankSettings | undefined;
  if (header.currency !== 'USD' || header.extension.toUpperCase() !== '.BIZ') fail('El formato SAT de Banco Bolivariano requiere dólares y extensión .BIZ.');
  if (!settings || !/^\d{5}$/.test(settings.companyCode) || settings.companyCode === '00000' || !/^[A-Z0-9]{8}$/.test(settings.filePrefix)) fail('Configure el código de empresa SAT y el identificador de ocho caracteres para el archivo.');
  if (settings.extendedCodesConfirmed !== true) fail('Confirme con el banco la activación de AMPINSTFIN antes de generar el formato vigente.');
  if (settings.subCompanyCode && !/^\d{6}$/.test(settings.subCompanyCode)) fail('El código de subempresa debe tener seis dígitos.');
  const reason = settings.paymentReason || 'RPA';
  if (!['RPA','VIA','COM','HON','DTE','DQU','AUT','ANT','PRE','UTI','REE','BON','DCU'].includes(reason)) fail('Seleccione un submotivo de pago válido.');
  const generatedOn = String(header.structureDefinition?.generatedOn || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(generatedOn) || !Number.isFinite(Date.parse(generatedOn + 'T12:00:00Z')) || new Date(generatedOn + 'T12:00:00Z').toISOString().slice(0, 10) !== generatedOn) fail('La fecha de generación del archivo no es válida.');
  const batchId = String(header.id);
  if (!/^[1-9]\d{0,14}$/.test(batchId) || !detail.items.length || detail.items.length > 500) fail('El lote debe contener entre 1 y 500 pagos y una secuencia válida.');
  const references = new Set<string>();
  const records = detail.items.map((item, index) => {
    const destination = item.destination;
    if (!destination || !/^\d{1,5}$/.test(destination.bankCode) || Number(destination.bankCode) <= 0) fail('El banco destinatario no tiene código SAT configurado.');
    const code = String(Number(destination!.bankCode)), sameBank = code === '34';
    if (!['Ahorros','Corriente'].includes(destination!.accountType)) fail('Seleccione Ahorros o Corriente para la cuenta del beneficiario.');
    if (!(sameBank ? /^\d{10}$/ : /^\d{1,18}$/).test(destination!.accountNumber) || /^0+$/.test(destination!.accountNumber)) fail('Revise la cuenta del beneficiario: Bolivariano requiere diez dígitos; otros bancos, hasta dieciocho.');
    const id = String(item.taxId).trim().toUpperCase();
    let type = item.idType;
    if (type === 'C' && !/^\d{10}$/.test(id) || type === 'R' && !/^\d{13}$/.test(id) || type === 'P' && !/^[A-Z0-9]{1,14}$/.test(id) || !['C','P','R'].includes(type) || /^0+$/.test(id)) fail('Revise la identificación del beneficiario para Ecuador.');
    if (type === 'R') {
      if (!['C','R'].includes(settings.rucType || '')) fail('Confirme con el banco el tipo de identificación que debe enviarse para RUC.');
      type = settings.rucType!;
    }
    const reference = String(item.id);
    if (!/^[1-9]\d{0,14}$/.test(reference) || references.has(reference)) fail('Las referencias de pago deben ser únicas y de hasta quince dígitos.');
    references.add(reference);
    const record = [
      'BZDET', String(index + 1).padStart(6, '0'), identifier(destination!.beneficiaryCode, 18, 'el código del beneficiario'), type,
      id.padEnd(14, ' '), alpha(item.supplier, 60), sameBank ? 'CUE' : 'COB', '001', '  ', destination!.accountType === 'Corriente' ? '03' : '04',
      destination!.accountNumber.padEnd(20, ' '), '1', bolivarianoCents(item.amount), alpha(destination!.concept, 60), reference.padStart(15, '0'),
      '0'.repeat(15), '0'.repeat(15), '0'.repeat(20), ' '.repeat(10), ' '.repeat(50), ' '.repeat(50), ' '.repeat(20), 'RPA',
      ' '.repeat(31), settings.companyCode, (settings.subCompanyCode || '').padEnd(6, ' '), reason, ' '.repeat(10), code.padStart(5, ' ')
    ].join('');
    if (Buffer.byteLength(record, 'ascii') !== 468 || record.length !== 468) fail('No fue posible formar el registro SAT de 468 posiciones.');
    return record;
  });
  const fileName = `${settings.filePrefix}${generatedOn.replace(/-/g, '')}${batchId.padStart(4, '0')}.BIZ`;
  return { fileName, mimeType: 'application/octet-stream', buffer: Buffer.from(records.join('\r\n') + '\r\n', 'ascii') };
}

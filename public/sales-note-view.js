import {downloadPagePdf} from './document-pdf-download.js?v=20261111-export-review';
import {escapeHtml,configureImage} from './html-safety.js?v=20261102-a03-media';
import {readRouteId} from './route-id.js?v=20261103-route-id-guard';
import {loadSalesFiscalDocuments} from './sales-fiscal-documents.js?v=20261208-hacienda-diagnostics';
const routeId=readRouteId(location.search);
if(routeId===null){
 document.getElementById('error').textContent='El identificador de la nota no es válido. Abra la nota desde la lista de notas.';
 document.getElementById('invoice').hidden=true;
 document.getElementById('edit').hidden=true;
 document.getElementById('print').disabled=true;
 document.getElementById('back').disabled=true;
}else{
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const kind = params.get('kind') === 'DEBIT' ? 'DEBIT' : 'CREDIT';
const credit = kind === 'CREDIT';
const title = credit ? 'Nota de crédito' : 'Nota de débito';
const id = routeId;
const token = localStorage.getItem('nexo_token') || sessionStorage.getItem('nexo_token');
const device = localStorage.getItem('nexo_device_token');

async function api(path) {
  const response = await fetch(path, {
    headers: { Authorization: `Bearer ${token}`, 'X-Device-Token': device }
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error?.message || 'No fue posible consultar la nota.');
  return data;
}

const esc=escapeHtml;
const money = (value, symbol) => `${symbol} ${Number(value || 0).toLocaleString('es-CR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})}`;
const dateFormatter = new Intl.DateTimeFormat('es-CR', {day:'2-digit',month:'long',year:'numeric',timeZone:'UTC'});
const date = value => {
  const day = new Date(`${String(value || '').slice(0,10)}T12:00:00Z`);
  return Number.isNaN(day.getTime()) ? '—' : dateFormatter.format(day);
};
const month = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''))
  ? new Intl.DateTimeFormat('es-CR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${value}-01T12:00:00Z`))
  : '—';

$('noteTitle').textContent=title;
$('back').onclick = () => history.length>1 ? history.back() : window.location.assign('/');
try {
  const data=await api('/api/sales/note-context/'+kind+'?action=view&id='+encodeURIComponent(id));
  const {credits,debits,noteLines,invoices,customers,products,currencies,countries}=data;
  const key = credit ? 'cn_id' : 'dn_id';
  const note = (credit ? credits : debits)
    .find(row => String(row[key]) === String(id));
  if (!note) throw Error('No se encontró la nota.');

  const invoice = invoices.find(row => String(row.invoice_id) === String(note.invoice_id)) || {};
  const customer = customers.find(row => String(row.customer_id) === String(note.customer_id)) || {};
  const sub=data.subsidiaries[0]||{};
  const currency = currencies.find(row => String(row.currency_id) === String(note.currency_id)) || {};
  const symbol = currency.symbol || currency.currency_code || '';
  const lines = noteLines.filter(row => row.note_kind === kind && String(row.note_id) === String(id));

  $('companyName').textContent = sub.name || 'Subsidiaria';
  $('companyAddress').textContent = sub.address || '';
  $('footerCompany').textContent = sub.name || '';
  configureImage($('logo'),sub.logo_url);
  const number = note[credit ? 'cn_number' : 'dn_number'];
  $('type').textContent = title.toUpperCase();
  $('number').textContent = number;
  $('customer').textContent = customer.company_name || 'Cliente';
  $('taxId').textContent = `Identificación fiscal: ${customer.tax_id || '—'}`;
  $('related').textContent = invoice.invoice_number || '—';
  $('date').textContent = date(note.note_date);
  $('currency').textContent = [currency.currency_code,currency.name].filter(Boolean).join(' - ') || '—';
  $('memo').textContent = note.memo || '—';

  let subtotal = 0;
  let tax = 0;
  $('lines').innerHTML = lines.map(line => {
    const product = products.find(item => String(item.product_id) === String(line.product_id)) || {};
    const country = countries.find(item => String(item.country_id) === String(line.service_country_id));
    subtotal += Number(line.amount);
    tax += Number(line.tax_amount);
    return `<tr><td><strong>${esc(product.display_name || 'Producto')}</strong>${line.note ? `<span class="product-code">${esc(line.note)}</span>` : ''}</td><td>${esc(country?.name || '—')}</td><td>${esc(month(line.service_month))}</td><td class="number">${esc(line.quantity)}</td><td class="number">${esc(money(line.unit_price, symbol))}</td><td class="number">${esc(money(line.amount, symbol))}</td><td class="number">${esc(money(line.tax_amount, symbol))}</td><td class="number">${esc(money(line.gross_amount, symbol))}</td></tr>`;
  }).join('')||'<tr><td colspan="8">La nota no contiene líneas.</td></tr>';
  $('subtotal').textContent = money(subtotal, symbol);
  $('tax').textContent = money(tax, symbol);
  $('total').textContent = money(note.amount, symbol);
  $('edit').hidden=!data.access?.canEdit;
  $('edit').href = `/sales-note-entry.html?kind=${kind}&id=${encodeURIComponent(id)}`;
  document.title = `${title} ${number}`;
  $('invoice').hidden = false;
  $('noteAudit').hidden = false;
  $('print').disabled = false;
  $('print').onclick = () => downloadPagePdf();
  const country = countries.find(row => String(row.country_id) === String(sub.country_id));
  void loadSalesFiscalDocuments({
    kind:credit?'credit':'debit',type:credit?'03':'02',id,number,
    costaRican:(sub.country_code_iso2??country?.country_code_iso2)==='CR'
  });
} catch (error) {
  $('error').textContent = error.message;
}
}

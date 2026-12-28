(() => {
  // This deferred classic script must snapshot a legacy handoff synchronously.
  // Keep the decimal contract in parity with route-id.js without an async import.
  const decimalId = value => typeof value === 'string' && value.length <= 16 && /^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value)) ? value : null;
  const auditTable = value => typeof value === 'string' && /^[a-z][a-z0-9_]*$/.test(value);
  const recordId = value => {
    if (value == null || value === '') return '';
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const text = String(value);
    return decimalId(text) ?? (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text) ? text : null);
  };
  const actorNames = { HUMAN: 'Usuario humano', AI_AGENT: 'Agente IA / LLM', SYSTEM_JOB: 'Proceso de sistema', EXTERNAL_API: 'API externa' };
  const auditHeading = 'Autoría del registro';
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  const setUI = (node, source) => {
    node.dataset.auditUiSource = source;
    delete node.dataset.i18n;
    const engine = window.GentiaI18n, binding = engine?.bindingFor?.(source);
    if (binding && !Object.keys(binding.parameters).length) node.dataset.i18n = binding.key;
    node.textContent = binding ? engine.t(binding.key, binding.parameters, source) : source;
    return node;
  };
  const uiElement = (tag, text, className) => setUI(element(tag, undefined, className), text);
  class RecordAudit extends HTMLElement {
    static observedAttributes = ['table', 'record-id'];
    constructor() { super(); this.attachShadow({ mode: 'open' }); }
    connectedCallback() { this.languageHandler = () => { this.shadowRoot.querySelectorAll('[data-audit-ui-source]').forEach(node => setUI(node, node.dataset.auditUiSource)); window.GentiaI18n?.translateRoot?.(this.shadowRoot); }; window.addEventListener('gentia:language-changed', this.languageHandler); this.schedule(); }
    disconnectedCallback() { window.removeEventListener('gentia:language-changed', this.languageHandler); this.controller?.abort(); }
    attributeChangedCallback() { this.controller?.abort(); this.schedule(); }
    schedule() {
      if (this.queued) return;
      this.queued = true;
      queueMicrotask(() => { this.queued = false; if (this.isConnected) void this.load(); });
    }
    frame() {
      const hasHeading = this.closest?.('[data-record-audit-panel], [data-record-audit-heading]');
      this.shadowRoot.innerHTML = `<style>
        :host{display:block;min-width:0;margin:12px 0;grid-column:1/-1;color:#233d59;font:13px/1.45 "DM Sans",system-ui,sans-serif}
        *,*::before,*::after{box-sizing:border-box}
        section{min-width:0;padding:14px;border:1px solid #dce7f1;border-radius:12px;background:#f5f8fc}
        h3,h4,p,dl,dd{margin:0}
        h3{margin-bottom:12px;color:#123462;font-size:15px;font-weight:750}
        :host([hide-heading]) h3{display:none}
        .actors{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px}
        .actor{min-width:0;padding:12px 14px;border:1px solid #dce7f1;border-radius:9px;background:#fff}
        .actor h4{margin-bottom:6px;color:#46627e;font-size:12px;font-weight:700}
        .actor strong{display:block;color:#122f52;font-size:14px;overflow-wrap:anywhere}
        .secondary{margin-top:3px;color:#4f657d;overflow-wrap:anywhere}
        .actor-kind{display:inline-block;margin-top:8px;padding:2px 8px;border-radius:6px;background:#eaf1fa;color:#294c72;font-size:11px;font-weight:650;overflow-wrap:anywhere}
        details{margin-top:10px;border:1px solid #dce7f1;border-radius:8px;background:#fff}
        summary{padding:8px 12px;color:#174375;cursor:pointer;font-weight:650}
        summary:focus-visible,.retry:focus-visible{outline:2px solid #1763ad;outline-offset:2px;border-radius:5px}
        .origins{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:9px 16px;padding:10px 12px 12px;border-top:1px solid #e6edf5}
        .origin{min-width:0}
        dt{color:#4f657d;font-size:12px}
        dt:not(:first-child){margin-top:8px}
        dd{margin-top:2px;overflow-wrap:anywhere;color:#1d3c60}
        .reference{font-family:ui-monospace,Consolas,monospace;font-size:12px}
        .error{color:#a02a30}
        .retry{margin:6px 0 0 8px;padding:5px 10px;border:1px solid #d1ddeb;border-radius:6px;background:#fff;color:#174375;font:inherit;font-weight:650;cursor:pointer}
        @media print{:host{display:none}}
      </style><section aria-label="${auditHeading}" data-i18n-aria-label="salesReview.text20">${hasHeading ? '' : `<h3 data-i18n="salesReview.text20">${auditHeading}</h3>`}<div class="content" aria-live="polite"></div></section>`;
      window.GentiaI18n?.translateRoot?.(this.shadowRoot);
      return this.shadowRoot.querySelector('.content');
    }
    async load() {
      this.controller?.abort();
      const controller = this.controller = new AbortController();
      const content = this.frame(), table = this.getAttribute('table'), id = recordId(this.getAttribute('record-id'));
      if (!auditTable(table) || id === null) {
        setUI(content, 'El identificador del registro no es válido para consultar su autoría.');
        content.classList.add('error'); return;
      }
      if (id === '') { setUI(content, 'El creador se registrará automáticamente al guardar.'); return; }
      const current = () => !controller.signal.aborted && this.controller === controller
        && this.getAttribute('table') === table && recordId(this.getAttribute('record-id')) === id;
      setUI(content, 'Consultando quién creó o modificó este registro…');
      try {
        const response = await fetch(`/api/audit/record-actor?${new URLSearchParams({ table, id })}`, {
          signal: controller.signal, cache: 'no-store', headers: {
            Authorization: `Bearer ${localStorage.getItem('nexo_token') || sessionStorage.getItem('nexo_token') || ''}`,
            'X-Device-Token': localStorage.getItem('nexo_device_token') || sessionStorage.getItem('nexo_device_token') || ''
          }
        });
        const row = await response.json();
        if (!current()) return;
        if (!response.ok) throw new Error(row.error?.message || 'No fue posible consultar la autoría.');
        if (!row) throw new Error('El registro no está disponible con sus permisos actuales.');
        this.render(content, row);
      } catch (error) {
        if (!current()) return;
        setUI(content, error.message);
        content.classList.add('error');
        const retry = uiElement('button', 'Reintentar', 'retry');
        retry.type = 'button';
        retry.onclick = () => this.load(); content.append(retry);
      }
    }
    render(content, row) {
      delete content.dataset.auditUiSource; delete content.dataset.i18n;
      content.replaceChildren();
      const actors = element('div', undefined, 'actors');
      const origins = element('div', undefined, 'origins');
      const legacy = row.created_by_email === 'legacy-unknown@nexo.invalid';
      for (const update of [false, true]) {
        const box = element('div', undefined, 'actor');
        box.append(uiElement('h4', update ? 'Última modificación por' : 'Creado por'));
        const name = row[update ? 'updated_by_name' : 'created_by_name'];
        const email = row[update ? 'updated_by_email' : 'created_by_email'];
        const kind = row[update ? 'updated_actor_type' : 'actor_type'];
        const actorKind = Object.hasOwn(actorNames, kind) ? actorNames[kind] : kind;
        if (!update && legacy) {
          box.append(uiElement('strong', 'Autor original no disponible.'),
            uiElement('p', 'Registro anterior a la activación de la auditoría.', 'secondary'));
        } else if (name || email) {
          const identity = name || email;
          box.append(element('strong', identity));
          if (email && email !== identity) box.append(element('p', email, 'secondary'));
          if (actorKind && actorKind !== identity) box.append(uiElement('span', actorKind, 'actor-kind'));
        } else {
          const empty = update
            ? (legacy ? 'Sin modificaciones registradas desde la activación de la auditoría.' : 'Sin modificaciones registradas.')
            : 'Autor original no disponible.';
          box.append(uiElement('p', empty, 'secondary'));
        }
        actors.append(box);
        const origin = element('dl', undefined, 'origin');
        const source = row[update ? 'updated_actor_source' : 'actor_source'];
        const reference = row[update ? 'updated_execution_context_id' : 'execution_context_id'];
        if (source) origin.append(uiElement('dt', update ? 'Origen de modificación' : 'Origen de creación'), element('dd', source));
        if (reference) origin.append(element('dt', update ? 'Referencia de modificación' : 'Referencia de creación'),
          element('dd', reference, 'reference'));
        if (origin.children.length) origins.append(origin);
      }
      content.append(actors);
      if (origins.children.length) {
        const details = element('details');
        details.append(uiElement('summary', 'Origen y referencias de la operación'), origins);
        content.append(details);
      }
    }
  }
  customElements.define('record-audit', RecordAudit);
  window.NexoRecordAudit = {
    button(table, id) {
      const checkedId = recordId(id);
      if (!auditTable(table) || checkedId === null || checkedId === '') return '';
      const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
      return `<button type="button" data-record-audit-table="${escape(table)}" data-record-audit-id="${escape(checkedId)}">Autoría</button>`;
    },
    show(table, id, selector = 'main') {
      const container = typeof selector === 'string' ? document.querySelector(selector) : selector;
      if (!container) return;
      let panel = [...container.children].find(child => child.tagName === 'RECORD-AUDIT');
      if (!panel) { panel = document.createElement('record-audit'); container.prepend(panel); }
      panel.setAttribute('table', auditTable(table) ? table : '');
      panel.setAttribute('record-id', recordId(id) ?? 'invalid');
    },
    refresh() { document.querySelectorAll('record-audit').forEach(panel => panel.schedule()); }
  };
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-record-audit-table]');
    if (!button) return;
    const id = recordId(button.dataset.recordAuditId);
    if (!auditTable(button.dataset.recordAuditTable) || id === null || id === '') return;
    event.preventDefault();
    const dialog = element('dialog', undefined, 'record-audit-dialog');
    dialog.setAttribute('aria-labelledby', 'record-audit-dialog-title');
    dialog.setAttribute('data-record-audit-heading', '');
    const styles = element('style', `
      .record-audit-dialog{box-sizing:border-box;width:min(700px,calc(100vw - 24px));max-height:calc(100dvh - 24px);padding:0;overflow:auto;border:1px solid #d6e2ef;border-radius:14px;color:#123462;background:#fff;font:14px "DM Sans",system-ui,sans-serif;box-shadow:0 20px 65px #0c264335}
      .record-audit-dialog::backdrop{background:#11294088}
      .record-audit-dialog header{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 16px;border-bottom:1px solid #e0e8f1;background:#f5f8fc}
      .record-audit-dialog h2{margin:0;font-size:17px}
      .record-audit-dialog button{min-height:36px;padding:5px 12px;border:1px solid #cad8e8;border-radius:7px;color:#173d69;background:#fff;font:inherit;cursor:pointer}
      .record-audit-dialog button:focus-visible{outline:2px solid #1763ad;outline-offset:2px}
      .record-audit-dialog .audit-dialog-body{padding:0 14px 2px}
    `);
    const header = element('header'), title = element('h2', auditHeading);
    title.id = 'record-audit-dialog-title';
    const body = element('div', undefined, 'audit-dialog-body'), close = uiElement('button', 'Cerrar');
    close.type = 'button';
    close.onclick = () => dialog.close();
    header.append(title, close);
    dialog.append(styles, header, body);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    window.NexoRecordAudit.show(button.dataset.recordAuditTable, id, body);
    dialog.showModal();
  });
  const page = location.pathname.split('/').pop(), query = new URLSearchParams(location.search);
  const pages = {
    'supplier-invoice-view.html': 'supplier_invoice', 'supplier-invoice-entry.html': 'supplier_invoice',
    'sales-invoice-view.html': 'invoice', 'sales-invoice-entry.html': 'invoice',
    'journal-view.html': 'journal', 'journal-entry.html': 'journal',
    'purchase-document-view.html': 'purchase_document', 'sales-document-view.html': 'sales_document',
    'supplier-payment-view.html': 'supplier_payment', 'customer-payment-view.html': 'customer_payment',
    'bank-check-view.html': 'bank_check', 'bank-check-entry.html': 'bank_check',
    'bank-deposit-view.html': 'bank_deposit', 'bank-deposit-entry.html': 'bank_deposit',
    'bank-fee-view.html': 'bank_fee', 'fixed-asset-view.html': 'asset', 'pdf-template-builder.html': 'pdf_templates'
  };
  if (/^(supplier|sales)-note-(view|entry)\.html$/.test(page)) {
    pages[page] = (page.startsWith('supplier') ? 'supplier_' : '') + (query.get('kind') === 'DEBIT' ? 'debit_note' : 'credit_note');
  }
  const auditLivesInListAction = page === 'journal-entry.html';
  if (!pages[page] || auditLivesInListAction) return;
  const ids = query.getAll('id');
  let id = ids.length === 1 ? decimalId(ids[0]) : null;
  if (ids.length > 0 && id === null) return;
  if (ids.length === 0 && (page === 'supplier-invoice-view.html' || (page === 'supplier-invoice-entry.html' && query.get('view') === '1'))) {
    const handoff = sessionStorage.getItem('nexo_view_supplier_invoice');
    id = decimalId(handoff);
    if (handoff !== null && id === null) return;
  }
  if (id === null && page.endsWith('-view.html')) return;
  document.addEventListener('DOMContentLoaded', () => window.NexoRecordAudit.show(pages[page], id, document.querySelector('[data-record-audit-panel]') || document.querySelector('main') || document.body), { once: true });
})();

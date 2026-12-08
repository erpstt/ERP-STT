const resultLimit = 8;
let catalogRequest;

function normalize(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es');
}

function catalog() {
  catalogRequest ??= fetch('/cr-cabys.json?v=20260601')
    .then(async response => {
      if (!response.ok) throw new Error('No se pudo cargar el catálogo CABYS.');
      const { catalogo } = await response.json();
      const entries = catalogo.map(([code, description]) => ({
        code, description, search: normalize(code + ' ' + description)
      }));
      return { entries, byCode: new Map(entries.map(entry => [entry.code, entry])) };
    })
    .catch(error => {
      catalogRequest = undefined;
      throw error;
    });
  return catalogRequest;
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function renderCabysField(container, savedCode, onSelect) {
  const field = element('div');
  field.className = 'fiscal-cabys';
  const label = element('label', 'Código CABYS');
  label.htmlFor = 'fiscalCabys';
  const input = element('input');
  input.id = 'fiscalCabys';
  input.type = 'search';
  input.name = 'codigoCabys';
  input.autocomplete = 'off';
  input.placeholder = 'Buscar por código o nombre';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'fiscalCabysResults');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-describedby', 'fiscalCabysStatus');
  const status = element('small');
  status.id = 'fiscalCabysStatus';
  status.setAttribute('role', 'status');
  const results = element('div');
  results.id = 'fiscalCabysResults';
  results.className = 'fiscal-cabys-results';
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', 'Coincidencias de CABYS');
  results.hidden = true;
  field.append(label, input, status, results);
  container.append(field);

  let selected = String(savedCode ?? '');
  let description = '';
  let matches = [];
  let active = -1;
  let revision = 0;
  input.value = selected;

  function closeResults() {
    revision++;
    matches = [];
    active = -1;
    results.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function select(entry) {
    selected = entry.code;
    description = entry.description;
    input.value = selected;
    input.setCustomValidity('');
    status.textContent = description;
    closeResults();
    onSelect(selected);
  }

  if (selected) {
    const original = selected;
    catalog().then(({ byCode }) => {
      if (selected !== original || input.value !== original) return;
      description = byCode.get(original)?.description ?? 'Código guardado en la ficha.';
      status.textContent = description;
    }).catch(() => {});
  }

  async function search() {
    closeResults();
    const query = input.value.trim();
    if (!query) {
      selected = '';
      description = '';
      input.setCustomValidity('');
      status.textContent = '';
      onSelect(undefined);
      return;
    }
    if (query === selected) {
      input.setCustomValidity('');
      status.textContent = description;
      return;
    }
    input.setCustomValidity('Seleccione un código CABYS de los resultados.');
    if (query.length < 3) {
      status.textContent = 'Escriba al menos 3 caracteres.';
      return;
    }
    const ticket = revision;
    status.textContent = 'Buscando en el catálogo CABYS…';
    try {
      const { entries, byCode } = await catalog();
      if (ticket !== revision || !input.isConnected) return;
      const exact = byCode.get(query);
      const words = normalize(query).split(/\s+/);
      matches = exact ? [exact] : [];
      if (!exact) {
        for (const entry of entries) {
          if (words.every(word => entry.search.includes(word))) matches.push(entry);
          if (matches.length === resultLimit) break;
        }
      }
      results.replaceChildren(...matches.map((entry, index) => {
        const option = element('button');
        option.type = 'button';
        option.tabIndex = -1;
        option.id = 'cabys-option-' + index;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.append(element('strong', entry.code), element('span', entry.description));
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.addEventListener('click', () => select(entry));
        return option;
      }));
      status.textContent = matches.length === 0 ? 'Sin coincidencias.' :
        matches.length === resultLimit ? 'Primeras 8 coincidencias. Puede precisar la búsqueda.' : 'Seleccione una coincidencia.';
      results.hidden = matches.length === 0;
      input.setAttribute('aria-expanded', String(matches.length > 0));
    } catch {
      if (ticket === revision) status.textContent = 'No se pudo cargar CABYS. Vuelva a intentar la búsqueda.';
    }
  }

  input.addEventListener('input', () => void search());
  input.addEventListener('focus', () => {
    if (selected && input.value === selected) input.select();
    else if (input.value) void search();
  });
  field.addEventListener('focusout', event => {
    // Touch and pointer selection can move focus to a result before its click.
    if (!field.contains(event.relatedTarget)) closeResults();
  });
  field.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      input.value = selected;
      input.setCustomValidity('');
      status.textContent = description;
      closeResults();
    } else if (event.target === input && event.key === 'Enter' && matches.length) {
      event.preventDefault();
      select(matches[Math.max(active, 0)]);
    } else if (event.target === input && ['ArrowDown', 'ArrowUp'].includes(event.key) && matches.length) {
      event.preventDefault();
      const offset = event.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 && offset < 0 ? matches.length - 1 : (active + offset + matches.length) % matches.length;
      for (const [index, option] of [...results.children].entries()) option.setAttribute('aria-selected', String(index === active));
      const option = results.children[active];
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    }
  });
}

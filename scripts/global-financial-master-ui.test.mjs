import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

// Exercise the real shell capability and action methods with synthetic state.
// No Vue mounting, browser, network, environment files or credentials.
const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const full = { canView: true, canCreate: true, canEdit: true, canDelete: true };
const slugs = ['account-groups', 'banks', 'payment-methods', 'payment-terms'];
function method(name) {
  const start = source.search(new RegExp('^    (?:async )?' + name + '\\s*\\(', 'm'));
  assert.ok(start >= 0, 'Missing shell method ' + name);
  const next = /\n    (?:async )?[A-Za-z_$][\w$]*\s*\(/g;
  next.lastIndex = start + 4;
  const end = next.exec(source);
  assert.ok(end, 'Missing shell method boundary ' + name);
  return vm.runInNewContext('({' + source.slice(start, end.index).trim().replace(/,\s*$/, '') + '})', {
    document: { querySelectorAll: () => [] }
  })[name];
}
function catalog(slug) {
  const line = source.split('\n').find(line => line.includes("slug:'" + slug + "',"));
  assert.ok(line, 'Missing real shell catalog ' + slug);
  return JSON.parse(JSON.stringify(vm.runInNewContext('(' + line.trim().replace(/,$/, '') + ')')));
}
const methods = Object.fromEntries(['canCurrentAction', 'openRecordForm', 'submitRecord', 'requestDelete', 'confirmDelete'].map(name => [name, method(name)]));
function state(c = catalog('account-groups')) {
  const calls = [];
  const value = {
    activeCatalog: c, activeCompany: { subsidiaryId: 7 }, activeCapability: { ...full },
    roleAccess: { loaded: true, isAdmin: false, grants: { 'accounting:chart-accounts': { ...full } } },
    recordDialog: { open: false, mode: 'form', id: 17, values: { synthetic: true } },
    tableError: '', dialogError: '', calls,
    api: async (...args) => { calls.push(args); throw Error('Unexpected synthetic UI IO'); }
  };
  value.canCurrentAction = methods.canCurrentAction.bind(value);
  return value;
}
function condition(expression, value) {
  return vm.runInNewContext(expression, { ...value, row: { [value.activeCatalog.primaryKey]: 17 } });
}

test('the four real financial master screens preserve explicit non-administrative CRUD when all required permissions exist', () => {
  for (const slug of slugs) {
    const s = state(catalog(slug));
    for (const action of ['view', 'create', 'edit', 'delete']) assert.equal(s.canCurrentAction(action), true, slug + ':' + action);
    assert.deepEqual(s.calls, []);
  }
});

test('financial master actions require a loaded view grant and selected company, including administrators', () => {
  for (const slug of slugs) for (const isAdmin of [false, true]) {
    const s = state(catalog(slug));
    s.roleAccess.isAdmin = isAdmin;
    for (const missing of ['loaded', 'company', 'view', 'capability']) {
      s.roleAccess.loaded = missing !== 'loaded';
      s.activeCompany = missing === 'company' ? null : { subsidiaryId: 7 };
      s.activeCapability = missing === 'capability' ? null : { ...full, canView: missing !== 'view' };
      for (const action of ['view', 'create', 'edit', 'delete']) assert.equal(s.canCurrentAction(action), false, slug + ':' + missing + ':' + action);
    }
  }
});

test('group edit always requires chart view and edit, even when only the group name or an unchanged flag is presented', () => {
  const s = state();
  for (const grant of [undefined, { canView: true, canEdit: false }, { canView: false, canEdit: true }]) {
    s.roleAccess.grants = grant ? { 'accounting:chart-accounts': grant } : {};
    for (const values of [{ group_name: 'Synthetic name' }, { pending_fx_revaluation: false }]) {
      s.recordDialog.values = values;
      assert.equal(s.canCurrentAction('edit'), false);
    }
    assert.equal(s.canCurrentAction('create'), true);
    assert.equal(s.canCurrentAction('view'), true);
  }
  s.roleAccess.grants = { 'accounting:chart-accounts': { canView: true, canEdit: true } };
  assert.equal(s.canCurrentAction('edit'), true);
});

test('group delete additionally requires group edit without inheriting the chart-edit dependency', () => {
  const s = state();
  s.roleAccess.grants = {};
  assert.equal(s.canCurrentAction('delete'), true);
  assert.equal(s.canCurrentAction('edit'), false);
  s.activeCapability.canEdit = false;
  assert.equal(s.canCurrentAction('delete'), false);
  s.activeCapability.canEdit = true;
  s.activeCapability.canDelete = false;
  assert.equal(s.canCurrentAction('delete'), false);
});

test('administrators retain coupled actions with valid context and unrelated catalogs retain their previous capability contract', () => {
  const admin = state();
  admin.roleAccess.isAdmin = true;
  admin.roleAccess.grants = {};
  assert.equal(admin.canCurrentAction('edit'), true);
  assert.equal(admin.canCurrentAction('delete'), true);
  const unrelated = state({ slug: 'unrelated', primaryKey: 'id' });
  unrelated.activeCompany = null;
  unrelated.activeCapability = null;
  for (const action of ['view', 'create', 'edit', 'delete']) assert.equal(unrelated.canCurrentAction(action), true);
});

test('real form and delete handlers reject missing coupled permissions before dialog mutation or IO', async () => {
  for (const [name, args, mode, errorKey] of [
    ['openRecordForm', [{ group_id: 17 }], 'edit', 'tableError'],
    ['submitRecord', [], 'edit', 'dialogError'],
    ['requestDelete', [{ group_id: 17 }], 'delete', 'tableError'],
    ['confirmDelete', [], 'delete', 'dialogError']
  ]) {
    const s = state();
    s.roleAccess.grants = {};
    if (mode === 'delete') s.activeCapability.canEdit = false;
    const before = JSON.stringify(s.recordDialog);
    await methods[name].apply(s, args);
    assert.equal(JSON.stringify(s.recordDialog), before, name);
    assert.deepEqual(s.calls, [], name);
    assert.match(s[errorKey], /permiso/);
  }
});

test('all four real master handlers also reject blind or stale create permissions before opening or submitting', async () => {
  for (const slug of slugs) for (const name of ['openRecordForm', 'submitRecord']) {
    const s = state(catalog(slug));
    s.activeCapability.canView = false;
    s.recordDialog.id = null;
    const before = JSON.stringify(s.recordDialog);
    await methods[name].call(s);
    assert.equal(JSON.stringify(s.recordDialog), before, slug + ':' + name);
    assert.deepEqual(s.calls, []);
    assert.match(name === 'openRecordForm' ? s.tableError : s.dialogError, /permiso/);
  }
});

test('actual create/edit/delete template conditions use the same coupled capability decisions', () => {
  const create = html.match(/<button v-if="(canCurrentAction\('create'\)[^"]+)" class="new-record" @click="openRecordForm\(\)"/);
  const edit = html.match(/<button v-if="([^"]+)" class="icon-action edit" title="Editar" aria-label="Editar registro" @click="openRecordForm\(row\)"/);
  const deletion = html.match(/<button v-if="([^"]+)" class="icon-action delete"[^>]*@click="requestDelete\(row\)"/);
  assert.ok(create && edit && deletion);
  assert.ok(deletion[1].includes("canCurrentAction('delete')"));
  const s = state();
  s.roleAccess.grants = {};
  assert.equal(condition(create[1], s), true);
  assert.equal(condition(edit[1], s), false);
  assert.equal(condition(deletion[1], s), true);
  s.activeCapability.canEdit = false;
  assert.equal(condition(deletion[1], s), false);
  s.activeCapability = { ...full };
  s.roleAccess.grants['accounting:chart-accounts'] = { ...full };
  assert.equal(condition(edit[1], s), true);
});

test('the shell and unchanged precompiled renderer share a fresh cache version', () => {
  const appRef = html.match(/<script type="module" src="([^"]*\/app\.js\?[^"]+)"/)?.[1];
  const renderRef = source.match(/import\s+\{render\}\s+from\s+['"]([^'"]+)['"]/)?.[1];
  assert.ok(appRef && renderRef);
  const appVersion = new URL(appRef, 'https://fixture.invalid').searchParams.get('v');
  const renderVersion = new URL(renderRef, 'https://fixture.invalid').searchParams.get('v');
  assert.equal(appVersion, '20261222-global-financial-master-access');
  assert.equal(renderVersion, appVersion);
  assert.notEqual(appVersion, '20261103-audit-raw-restricted-v2');
});

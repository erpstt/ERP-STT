import assert from 'node:assert/strict';
import { test, before, after, afterEach } from 'node:test';
import { assertIsolatedTestArgs } from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const { isolatedFxOperatorRuntime, syntheticFxConfig } = await import('./fixtures/isolated-fx-operator-runtime.mjs');
let boundary;
before(async () => { boundary = await isolatedFxOperatorRuntime(); });
afterEach(() => boundary.assertClean());
after(async () => { if (boundary) await boundary.close(); });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const input = () => ({ countryCode: 'ZZ', countryName: 'Synthetic <country>', currencyPair: 'USD/ZZZ', effectiveDate: '2040-05-15', cause: new Error('<synthetic failure>') });

function fixture({ roles = [{ role_id: 701 }], links = [{ user_id: 801 }, { user_id: 801 }, { user_id: 802 }], users = [{ email: ' ADMIN@example.invalid ' }, { email: 'admin@example.invalid' }, { email: 'bad,address@example.invalid' }, { email: 'second@example.invalid' }] } = {}) {
  const runtime = boundary.createAlertRuntime();
  const state = { incident: { incident_id: 901, notified_at: null }, saves: [], patches: [], sends: 0 };
  runtime.useFetch(request => {
    assert.equal(request.headers.get('apikey'), syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(request.headers.get('Content-Type'), 'application/json');
    if (request.kind === 'exchange_rate_update_incidents' && request.method === 'POST') {
      state.saves.push(request.body); assert.equal(request.url.searchParams.get('on_conflict'), 'country_code,currency_pair,effective_date');
      assert.equal(request.headers.get('Prefer'), 'resolution=merge-duplicates,return=representation');
      return json([state.incident]);
    }
    if (request.kind === 'exchange_rate_update_incidents' && request.method === 'PATCH') {
      state.patches.push(request); Object.assign(state.incident, request.body); return json(null);
    }
    if (request.kind === 'roles') { assert.equal(request.url.searchParams.get('role_name'), 'in.(Administrador,Administrator,Admin)'); return json(roles); }
    if (request.kind === 'user_roles') { assert.equal(request.url.searchParams.get('role_id'), 'in.(701)'); return json(links); }
    if (request.kind === 'users') {
      assert.equal(request.url.searchParams.get('is_active'), 'eq.true'); assert.equal(request.url.searchParams.get('user_id'), 'in.(801,802)'); return json(users);
    }
    assert.fail('Unexpected in-memory alert request');
  });
  const send = async mail => { state.sends++; runtime.mails.push(mail); return { accepted: mail.bcc, messageId: 'synthetic' }; };
  return { runtime, state, send };
}

test('legacy alert entrypoint now uses only synthetic configuration and a private empty CWD', () => {
  assert.equal(process.cwd(), boundary.directory);
  for (const name of ['SUPABASE_DB_PASSWORD', 'DATABASE_URL', 'PGPASSWORD', 'ERP_TEST_PASSWORD', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'CHROME_PATH']) assert.equal(Object.hasOwn(process.env, name), false);
  assert.equal(process.env.SMTP_HOST, syntheticFxConfig.SMTP_HOST);
});

test('current alert service records failure, selects active administrator emails and deduplicates notification', async () => {
  const { runtime, state, send } = fixture();
  const first = await runtime.service.reportExchangeRateFailure(input(), send);
  assert.equal(first.sent, true); assert.equal(first.recipients, 2);
  const second = await runtime.service.reportExchangeRateFailure(input(), send);
  assert.equal(second.sent, false); assert.equal(second.reason, 'already-notified');
  assert.equal(state.sends, 1); assert.equal(state.saves.length, 2);
  assert.equal(runtime.requests.filter(request => request.kind === 'roles').length, 1);
  assert.deepEqual(Array.from(runtime.mails[0].bcc), ['admin@example.invalid', 'second@example.invalid']);
  assert.equal(state.saves[0].country_code, 'ZZ'); assert.equal(state.saves[0].currency_pair, 'USD/ZZZ');
  assert.equal(state.saves[0].effective_date, '2040-05-15'); assert.equal(state.saves[0].resolved_at, null);
  assert.match(state.incident.notified_at, /^\d{4}-\d{2}-\d{2}T/); assert.equal(state.incident.last_notification_error, null);
  assert.equal(runtime.transports.length, 0, 'Override never creates even a mock SMTP transport');
});

test('alert HTML escapes country, pair, date and error while preserving text and safe mail options', async () => {
  const { runtime, send } = fixture();
  const value = { ...input(), countryName: '<script>synthetic</script>', currencyPair: '<USD/ZZZ>', effectiveDate: '<2040-05-15>' };
  await runtime.service.reportExchangeRateFailure(value, send);
  const mail = runtime.mails[0];
  assert.match(mail.html, /GENTIA/); assert.match(mail.html, /&lt;script&gt;synthetic&lt;\/script&gt;/);
  assert.match(mail.html, /&lt;USD\/ZZZ&gt;/); assert.match(mail.html, /&lt;2040-05-15&gt;/); assert.match(mail.html, /&lt;synthetic failure&gt;/);
  assert.doesNotMatch(mail.html, /<script>|<synthetic failure>/);
  assert.match(mail.text, /<synthetic failure>/); assert.ok(mail.subject.length <= 200);
  assert.equal(mail.disableFileAccess, true); assert.equal(mail.disableUrlAccess, true);
});

test('missing administrator roles, links or valid addresses stop before sending and persist a reason', async () => {
  for (const settings of [{ roles: [] }, { links: [] }, { users: [{ email: 'not-an-address' }] }]) {
    const { runtime, state, send } = fixture(settings);
    const result = await runtime.service.reportExchangeRateFailure(input(), send);
    assert.equal(result.sent, false); assert.equal(result.reason, 'no-recipients'); assert.equal(state.sends, 0);
    assert.equal(state.incident.notified_at, null); assert.match(state.incident.last_notification_error, /administradores/);
  }
});

test('disabled or incomplete SMTP records the reason without transport construction', async () => {
  for (const change of [{ EMAIL_NOTIFICATIONS_ENABLED: 'false' }, { SMTP_HOST: '' }, { SMTP_PORT: '0' }]) {
    const { runtime, state, send } = fixture(); Object.assign(runtime.configuration, change);
    const result = await runtime.service.reportExchangeRateFailure(input(), send);
    assert.equal(result.sent, false); assert.equal(result.reason, 'smtp-disabled');
    assert.equal(state.sends, 0); assert.equal(runtime.transports.length, 0); assert.match(state.incident.last_notification_error, /SMTP/);
  }
});

test('real alert path configures TLS and closes its in-memory transport after success', async () => {
  for (const [port, secure, requireTLS] of [['587', false, true], ['465', true, false]]) {
    const { runtime, state } = fixture(); runtime.configuration.SMTP_PORT = port;
    const result = await runtime.service.reportExchangeRateFailure(input());
    assert.equal(result.sent, true); assert.equal(runtime.transports.length, 1); assert.equal(runtime.mails.length, 1);
    const transport = runtime.transports[0];
    assert.equal(transport.options.port, Number(port)); assert.equal(transport.options.secure, secure); assert.equal(transport.options.requireTLS, requireTLS);
    assert.equal(transport.options.disableFileAccess, true); assert.equal(transport.options.disableUrlAccess, true);
    assert.equal(transport.closed, true); assert.ok(state.incident.notified_at);
  }
});

test('empty SMTP acceptance and send exceptions leave the incident unnotified and close transport', async () => {
  for (const mode of ['rejected', 'thrown']) {
    const { runtime, state } = fixture();
    if (mode === 'rejected') runtime.transportResult({ accepted: [] }); else runtime.transportError(Error('synthetic send failure'));
    await assert.rejects(runtime.service.reportExchangeRateFailure(input()), /No fue posible enviar la alerta/);
    assert.equal(state.incident.notified_at, null); assert.ok(state.incident.last_notification_error);
    assert.equal(runtime.transports[0].closed, true);
  }
});

test('service configuration and incident persistence errors fail before recipients or mail', async () => {
  const missing = fixture(); delete missing.runtime.configuration.SUPABASE_SERVICE_ROLE_KEY;
  await assert.rejects(missing.runtime.service.reportExchangeRateFailure(input()), /configuraci/); assert.equal(missing.runtime.requests.length, 0);
  const failed = fixture(); failed.runtime.useFetch(() => json({ message: 'synthetic incident failure' }, 503));
  await assert.rejects(failed.runtime.service.reportExchangeRateFailure(input()), /synthetic incident failure/);
  assert.equal(failed.runtime.requests.length, 1); assert.equal(failed.runtime.mails.length, 0);
});

test('error length is bounded and resolve updates only the requested unresolved incident identity', async () => {
  const { runtime, state, send } = fixture();
  await runtime.service.reportExchangeRateFailure({ ...input(), cause: new Error('x'.repeat(2000)) }, send);
  assert.equal(state.saves[0].error_message.length, 1500);
  await runtime.service.resolveExchangeRateFailure('Z&Z', 'USD/ZZZ&x', '2040-05-15');
  const request = state.patches.at(-1);
  assert.equal(request.url.searchParams.get('country_code'), 'eq.Z&Z'); assert.equal(request.url.searchParams.get('currency_pair'), 'eq.USD/ZZZ&x');
  assert.equal(request.url.searchParams.get('effective_date'), 'eq.2040-05-15'); assert.equal(request.url.searchParams.get('resolved_at'), 'is.null');
  assert.match(request.body.resolved_at, /^\d{4}-\d{2}-\d{2}T/);
});

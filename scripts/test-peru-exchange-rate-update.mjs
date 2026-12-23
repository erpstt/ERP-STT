import assert from 'node:assert/strict';
import { test, before, after, afterEach } from 'node:test';
import { assertIsolatedTestArgs } from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const { isolatedFxOperatorRuntime, syntheticFxAuthorization, syntheticFxConfig } = await import('./fixtures/isolated-fx-operator-runtime.mjs');
let boundary;
before(async () => { boundary = await isolatedFxOperatorRuntime(); });
afterEach(() => boundary.assertClean());
after(async () => { if (boundary) await boundary.close(); });
const day = '2040-05-15';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const periods = rows => ({ periods: rows ?? [
  { name: '16.May.40', values: ['20', '30'] }, { name: '13.May.40', values: ['2.5', '3.25'] },
  { name: '14.May.40', values: ['3', '3.5'] }, { name: '15.May.40', values: ['n.d.', 'n.d.'] },
] });
const currencies = { USD: { currency_id: 7101, currency_code: 'USD' }, PEN: { currency_id: 7102, currency_code: 'PEN' } };

function fixture(overrides = {}) {
  const runtime = boundary.createPeruRuntime(), state = { stored: null };
  runtime.useFetch(async request => {
    if (overrides[request.kind]) return overrides[request.kind](request);
    if (request.kind === 'provider') return json(periods());
    if (request.kind === 'relay') return new Response('Synthetic relay unavailable', { status: 503 });
    if (request.kind === 'currencies') {
      const code = request.url.searchParams.get('currency_code')?.slice(3);
      const currency = code ? currencies[code] : Object.values(currencies).find(row => 'eq.' + row.currency_id === request.url.searchParams.get('currency_id'));
      return json(currency ? [currency] : []);
    }
    if (request.kind === 'user_company_sessions') return json([{ subsidiary_id: 7201 }]);
    if (request.kind === 'subsidiaries') return json([{ currency_id: currencies.PEN.currency_id }]);
    if (request.kind === 'rpc') {
      if (request.name === 'exchange_rate_source_context') return { id: null, revision: 'synthetic-revision' };
      const body = request.body;
      state.stored = request.name === 'ingest_official_exchange_rate'
        ? { exchange_rate_id: 7301, from_currency_id: body.p_from, to_currency_id: body.p_to, effective_date: body.p_date, spot_rate: body.p_rate }
        : { exchange_rate_id: 7301, ...body.p_payload };
      return state.stored;
    }
    assert.fail('Unexpected in-memory Peru request');
  });
  return { runtime, state };
}

test('legacy Peru entrypoint uses only synthetic configuration and an empty owned CWD', () => {
  assert.equal(process.cwd(), boundary.directory);
  for (const name of ['SUPABASE_DB_HOST', 'SUPABASE_DB_PASSWORD', 'DATABASE_URL', 'PGPASSWORD', 'ERP_TEST_PASSWORD', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'CHROME_PATH']) assert.equal(Object.hasOwn(process.env, name), false);
  assert.equal(process.env.SUPABASE_URL, syntheticFxConfig.SUPABASE_URL);
});

test('automatic pipeline uses current parser and persists one generated USD/PEN rate through the real ingestion mapping', async () => {
  const { runtime, state } = fixture();
  const result = await runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day);
  assert.equal(result.monedaOrigen, 'USD'); assert.equal(result.monedaDestino, 'PEN');
  assert.equal(result.fechaEfectiva, day); assert.equal(result.fechaFuente, '2040-05-14');
  assert.equal(result.tipoCambio, 3.5); assert.equal(result.tasaCompra, 3); assert.equal(result.tasaVenta, 3.5);
  assert.equal(result.guardado, true); assert.equal(result.registro, state.stored);
  assert.equal(state.stored.spot_rate, 3.5); assert.equal(state.stored.effective_date, day);
  assert.equal(state.stored.from_currency_id, currencies.USD.currency_id); assert.equal(state.stored.to_currency_id, currencies.PEN.currency_id);
  assert.deepEqual(runtime.requests.map(request => request.kind), ['currencies', 'currencies', 'provider', 'rpc']);
  const provider = runtime.requests.find(request => request.kind === 'provider');
  assert.equal(provider.url.pathname, '/estadisticas/series/api/PD04639PD-PD04640PD/json/2040-05-08/2040-05-15/esp');
  assert.equal(provider.headers.get('Accept'), 'application/json'); assert.ok(provider.signal instanceof AbortSignal);
  assert.equal(provider.headers.has('Authorization'), false); assert.equal(provider.headers.has('apikey'), false);
  for (const request of runtime.requests.filter(item => item.kind === 'currencies')) {
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(request.headers.get('apikey'), syntheticFxConfig.SUPABASE_ANON_KEY);
  }
  const rpc = runtime.requests.at(-1); assert.equal(rpc.name, 'ingest_official_exchange_rate');
  assert.equal(rpc.auth, 'Bearer ' + syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY); assert.equal(Object.hasOwn(rpc.body, 'p_payload'), false);
});

test('manual pipeline keeps source-context revision and actor authorization instead of automatic ingestion', async () => {
  const { runtime, state } = fixture();
  const result = await runtime.service.consultarYGuardarTipoDeCambioPE(syntheticFxAuthorization, { monedaOrigen: ' usd ', monedaDestino: ' pen ', fechaEfectiva: day });
  assert.equal(result.guardado, true); assert.equal(result.tipoCambio, 3.5);
  const calls = runtime.requests.filter(request => request.kind === 'rpc');
  assert.deepEqual(calls.map(request => request.name), ['exchange_rate_source_context', 'save_exchange_rate']);
  assert.ok(calls.every(request => request.auth === syntheticFxAuthorization));
  assert.equal(calls[1].body.p_catalog, 'exchange-rates'); assert.equal(calls[1].body.p_id, null);
  assert.equal(calls[1].body.p_payload._revision, 'synthetic-revision'); assert.equal(state.stored.spot_rate, 3.5);
});

test('manual default destination resolves the synthetic active company without leaking service authorization', async () => {
  const { runtime } = fixture();
  const result = await runtime.service.consultarYGuardarTipoDeCambioPE(syntheticFxAuthorization, { fechaEfectiva: day });
  assert.equal(result.monedaDestino, 'PEN');
  const session = runtime.requests.find(request => request.kind === 'user_company_sessions');
  assert.equal(session.url.searchParams.get('session_id'), 'eq.p176-synthetic-session');
  assert.ok(runtime.requests.filter(request => request.headers).every(request => !request.headers.get('Authorization') || request.headers.get('Authorization') === syntheticFxAuthorization));
});

test('inverse and same-currency results preserve arithmetic while same currency performs no provider or persistence call', async () => {
  const inverse = fixture(); const rate = await inverse.runtime.service.obtenerTipoDeCambioPE('PEN', 'USD', day);
  assert.equal(rate.tipoCambio, 1 / 3.5); assert.equal(rate.tasaVenta, 3.5);
  const same = fixture();
  const result = await same.runtime.service.consultarYGuardarTipoDeCambioPE(syntheticFxAuthorization, { monedaOrigen: 'USD', monedaDestino: 'USD', fechaEfectiva: day });
  assert.equal(result.tipoCambio, 1); assert.equal(result.guardado, false);
  assert.deepEqual(same.runtime.requests.map(request => request.kind), ['currencies', 'currencies']);
});

test('missing automatic service key or missing currency stops before provider and ingestion', async () => {
  const missing = fixture(); delete missing.runtime.configuration.SUPABASE_SERVICE_ROLE_KEY;
  await assert.rejects(missing.runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day), /SUPABASE_SERVICE_ROLE_KEY/);
  assert.equal(missing.runtime.requests.length, 0);
  const currency = fixture({ currencies: () => json([]) });
  await assert.rejects(currency.runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day), /cat.logo de Monedas/);
  assert.equal(currency.state.stored, null); assert.ok(currency.runtime.requests.every(request => request.kind === 'currencies'));
});

test('official responses without a valid in-range positive rate never cause persistence', async () => {
  const rows = [
    { name: '07.May.40', values: ['3', '3.5'] }, { name: '16.May.40', values: ['3', '3.5'] },
    { name: '15.May.40', values: ['0', '4'] }, { name: '14.May.40', values: ['3', '-4'] }, { name: '13.May.40', values: ['n.d.', 'n.d.'] },
  ];
  const { runtime, state } = fixture({ provider: () => json(periods(rows)) });
  await assert.rejects(runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day), /7 d.as anteriores/);
  assert.equal(state.stored, null); assert.equal(runtime.requests.filter(request => request.kind === 'provider').length, 1);
  assert.equal(runtime.requests.some(request => request.kind === 'rpc'), false);
});

test('invalid dates and unsupported pairs fail without provider or persistence calls', async () => {
  const { runtime } = fixture();
  await assert.rejects(runtime.service.obtenerTipoDeCambioPE('EUR', 'PEN', day), /admite/);
  await assert.rejects(runtime.service.obtenerTipoDeCambioPE('USD', 'PEN', 'not-a-date'), /fecha efectiva/);
  assert.equal(runtime.requests.length, 0);
});

test('default automatic provider retry is bounded and an error page is never saved as a rate', async () => {
  let attempts = 0;
  const { runtime, state } = fixture({ provider: () => { attempts++; return new Response('<html>synthetic private provider context</html>', { status: 403 }); } });
  await assert.rejects(runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day), error => /5 intentos/.test(error.message) && /403/.test(error.message) && !error.message.includes('synthetic private provider context'));
  assert.equal(attempts, 5); assert.equal(runtime.waits.length, 4);
  for (const [index, base] of [750, 1500, 3000, 6000].entries()) assert.ok(runtime.waits[index] >= base && runtime.waits[index] <= base + 299);
  assert.equal(state.stored, null); assert.equal(runtime.requests.some(request => request.kind === 'rpc'), false);
});

test('current client retries transient statuses and challenge HTML with bounded injected waiting', async () => {
  const { runtime } = fixture(); let attempts = 0; const waits = [];
  const response = await runtime.service.consultarSeriesSbs('2040-05-08', day, {
    fetch: async () => ++attempts === 1 ? new Response('synthetic error page', { status: 429, headers: { 'Retry-After': '90' } })
      : attempts === 2 ? new Response('<html>synthetic challenge</html>') : json(periods()),
    wait: async delay => waits.push(delay), random: () => 0,
  });
  assert.equal(response.periods.length, 4); assert.equal(attempts, 3); assert.deepEqual(waits, [30000, 1500]);
  assert.equal(runtime.requests.length, 0, 'Explicit in-memory provider does not route through transport');
});

test('ingestion failures propagate without reporting a saved rate or retrying the write', async () => {
  const { runtime, state } = fixture({ rpc: () => { throw Error('synthetic ingestion denied'); } });
  await assert.rejects(runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day), /synthetic ingestion denied/);
  assert.equal(state.stored, null); assert.equal(runtime.requests.filter(request => request.kind === 'rpc').length, 1);
});

test('actual official transport recovers a provider rejection through the authenticated synthetic relay', async () => {
  const { runtime, state } = fixture({ provider: () => new Response('Synthetic provider rejection', { status: 403 }), relay: request => {
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(request.headers.get('apikey'), syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY);
    assert.deepEqual(request.body, { country: 'PE', date: day }); assert.ok(request.signal instanceof AbortSignal);
    return json({ country: 'PE', date: day, upstreamStatus: 200, body: JSON.stringify(periods()) });
  } });
  const result = await runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day);
  assert.equal(result.tipoCambio, 3.5); assert.equal(result.guardado, true); assert.equal(state.stored.spot_rate, 3.5);
  assert.deepEqual(runtime.requests.map(request => request.kind), ['currencies', 'currencies', 'provider', 'relay', 'rpc']);
  assert.equal(runtime.requests.find(request => request.kind === 'provider').headers.has('Authorization'), false);
  assert.equal(runtime.waits.length, 0);
});

test('relay country, date, status and body validation cannot substitute an unrelated rate or bypass the retry bound', async () => {
  for (const invalid of [
    { country: 'AR', date: day, upstreamStatus: 200, body: JSON.stringify(periods()) },
    { country: 'PE', date: '2040-05-14', upstreamStatus: 200, body: JSON.stringify(periods()) },
    { country: 'PE', date: day, upstreamStatus: 503, body: JSON.stringify(periods()) },
    { country: 'PE', date: day, upstreamStatus: 200, body: {} },
    { country: 'PE', date: day, upstreamStatus: 200, body: 'x'.repeat(1000001) },
  ]) {
    const { runtime, state } = fixture({ provider: () => new Response('Synthetic provider rejection', { status: 403 }), relay: () => json(invalid) });
    await assert.rejects(runtime.service.consultarYGuardarTipoDeCambioPEAutomatico(day), /HTTP 403/);
    assert.equal(state.stored, null); assert.equal(runtime.requests.filter(request => request.kind === 'rpc').length, 0);
    assert.equal(runtime.requests.filter(request => request.kind === 'provider').length, 5);
    assert.equal(runtime.requests.filter(request => request.kind === 'relay').length, 5); assert.equal(runtime.waits.length, 4);
  }
});

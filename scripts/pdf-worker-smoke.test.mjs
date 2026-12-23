import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPdfWorkerSmoke } from './pdf-worker-smoke.mjs';

const privateUrl = 'http://gentia-pdf.railway.internal:8080';
const token = 'smoke-fixture-'.repeat(4);
const pdf = Buffer.from('%PDF-1.4\nsynthetic worker smoke\n%%EOF');
const maximumPdf = 24 * 1024 * 1024;
const secretMessage = 'synthetic-private-error-never-include';
const health = (value = { status: 'ready', sandboxRequired: true }) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const document = (body = pdf, options = {}) => new Response(body, { headers: { 'Content-Type': 'application/pdf' }, ...options });
const normalResponses = () => [health(), new Response('{}', { status: 401 }), new Response('{}', { status: 400 }), document(), document(), health()];

async function withConfiguration(configuration, run) {
  const names = ['PDF_RENDERER_URL', 'PDF_RENDERER_TOKEN', 'SUPABASE_URL', 'SMTP_PASSWORD', 'DATABASE_URL'];
  const previous = new Map(names.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  try {
    for (const [name, value] of Object.entries({ PDF_RENDERER_URL: privateUrl, PDF_RENDERER_TOKEN: token,
      SUPABASE_URL: 'https://synthetic.supabase.invalid', SMTP_PASSWORD: 'synthetic-mail-canary', DATABASE_URL: 'postgresql://synthetic.invalid/unused', ...configuration })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    globalThis.fetch = () => { throw Error('PDF_SMOKE_FORBIDDEN_REAL_FETCH'); };
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

function fakeFetch(responses, requests = []) {
  return async (url, options) => {
    const index = requests.length;
    requests.push({ url: String(url), options });
    assert.ok(index < responses.length, 'No unexpected request after failure');
    const result = responses[index];
    if (result instanceof Error) throw result;
    return typeof result === 'function' ? result() : result;
  };
}
function redacted(result) {
  const output = JSON.stringify(result);
  for (const value of [token, privateUrl, secretMessage, 'synthetic-mail-canary', 'postgresql://synthetic.invalid/unused', 'synthetic.supabase.invalid']) {
    assert.equal(output.includes(value), false, 'Diagnostic output must not include private configuration or exception text');
  }
  assert.doesNotMatch(output, /<!doctype|<html|%PDF|authorization/i);
}

test('worker smoke checks health, authentication and two synthetic PDFs with private fixed requests', async () => {
  await withConfiguration({}, async () => {
    const requests = [];
    const result = await runPdfWorkerSmoke(fakeFetch(normalResponses(), requests));
    assert.equal(result.ok, true);
    assert.equal(result.checks.length, 6);
    assert.ok(result.checks.every(check => check.ok));
    assert.equal(requests.length, 6);
    assert.deepEqual(requests.map(request => request.url), ['/health', '/render', '/render', '/render', '/render', '/health'].map(path => privateUrl + path));
    assert.deepEqual(requests.map(request => request.options.method), ['GET', 'POST', 'POST', 'POST', 'POST', 'GET']);
    for (const request of requests) {
      assert.equal(request.options.redirect, 'error');
      assert.ok(request.options.signal instanceof AbortSignal);
      assert.equal(request.options.signal.aborted, false);
      for (const canary of ['synthetic-mail-canary', 'postgresql://synthetic.invalid/unused', 'synthetic.supabase.invalid']) {
        assert.equal(JSON.stringify(request.options).includes(canary), false);
      }
    }
    assert.equal(new Headers(requests[1].options.headers).has('Authorization'), false);
    for (const request of requests.slice(2, 5)) assert.equal(new Headers(request.options.headers).get('Authorization'), 'Bearer ' + token);
    for (const request of [requests[3], requests[4]]) {
      assert.equal(new Headers(request.options.headers).get('Content-Type'), 'application/json');
      const payload = JSON.parse(request.options.body);
      assert.deepEqual(Object.keys(payload), ['html']);
      assert.match(payload.html, /^<!doctype html>/i);
      assert.doesNotMatch(payload.html, /https?:|file:|<script|<iframe/i);
    }
    assert.deepEqual(result.checks.filter(check => check.bytes !== undefined).map(check => check.bytes), [pdf.length, pdf.length]);
    redacted(result);
  });
});

for (const [name, configuration, error] of [
  ['absent configuration', { PDF_RENDERER_URL: undefined, PDF_RENDERER_TOKEN: undefined }, 'CONFIGURATION_MISSING'],
  ['public destination', { PDF_RENDERER_URL: 'https://example.invalid' }, 'CONFIGURATION_INVALID'],
  ['invalid token', { PDF_RENDERER_TOKEN: 'short' }, 'CONFIGURATION_INVALID'],
  ['destination with credentials', { PDF_RENDERER_URL: 'http://synthetic:private@gentia-pdf.railway.internal:8080' }, 'CONFIGURATION_INVALID'],
]) test('worker smoke rejects ' + name + ' before fetching', async () => {
  await withConfiguration(configuration, async () => {
    let requests = 0;
    const result = await runPdfWorkerSmoke(async () => { requests++; throw Error(secretMessage); });
    assert.equal(result.ok, false); assert.equal(result.error, error); assert.deepEqual(result.checks, []); assert.equal(requests, 0); redacted(result);
  });
});

for (const [name, response, error] of [
  ['health HTTP error', () => new Response(secretMessage, { status: 503 }), 'HTTP_STATUS'],
  ['health wrong MIME', () => new Response('{}', { headers: { 'Content-Type': 'text/html' } }), 'INVALID_MIME'],
  ['blocked readiness', () => health({ status: 'blocked', sandboxRequired: true }), 'NOT_READY'],
  ['missing sandbox', () => health({ status: 'ready', sandboxRequired: false }), 'SANDBOX_REQUIRED'],
  ['malformed health JSON', () => new Response(secretMessage, { headers: { 'Content-Type': 'application/json' } }), 'INVALID_HEALTH'],
  ['oversized health', () => new Response(' '.repeat(4097), { headers: { 'Content-Type': 'application/json' } }), 'BODY_LIMIT'],
]) test('worker smoke rejects ' + name + ' before rendering', async () => {
  await withConfiguration({}, async () => {
    const requests = [];
    const result = await runPdfWorkerSmoke(fakeFetch([response()], requests));
    assert.equal(result.ok, false); assert.equal(result.checks.length, 1); assert.equal(result.checks[0].ok, false); assert.equal(result.checks[0].error, error); assert.equal(requests.length, 1); redacted(result);
  });
});

for (const [name, index, wrongStatus] of [['unauthenticated request', 1, 403], ['invalid JSON', 2, 422]]) {
  test('worker smoke requires the exact rejection status for ' + name, async () => {
    await withConfiguration({}, async () => {
      const responses = normalResponses(); responses[index] = new Response(secretMessage, { status: wrongStatus });
      const requests = [];
      const result = await runPdfWorkerSmoke(fakeFetch(responses, requests));
      assert.equal(result.ok, false); assert.equal(result.checks.length, index + 1); assert.equal(requests.length, index + 1);
      assert.equal(result.checks[index].status, wrongStatus); assert.equal(result.checks[index].error, 'HTTP_STATUS'); redacted(result);
    });
  });
}

for (const [name, response, error] of [
  ['PDF HTTP error', () => new Response(secretMessage, { status: 503 }), 'HTTP_STATUS'],
  ['PDF wrong MIME', () => new Response(pdf, { headers: { 'Content-Type': 'text/plain' } }), 'INVALID_MIME'],
  ['PDF invalid signature', () => document('synthetic non-PDF'), 'INVALID_PDF'],
  ['PDF excessive content length', () => document(pdf, { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(maximumPdf + 1) } }), 'BODY_LIMIT'],
]) test('worker smoke rejects ' + name + ' and stops subsequent checks', async () => {
  await withConfiguration({}, async () => {
    const responses = normalResponses(); responses[3] = response();
    const requests = [];
    const result = await runPdfWorkerSmoke(fakeFetch(responses, requests));
    assert.equal(result.ok, false); assert.equal(result.checks.length, 4); assert.equal(requests.length, 4); assert.equal(result.checks[3].error, error); redacted(result);
  });
});

test('worker smoke cancels a PDF stream exceeding the decoded byte cap', async () => {
  await withConfiguration({}, async () => {
    let cancelled = false;
    const large = new Uint8Array(maximumPdf + 1); large.set(Buffer.from('%PDF'));
    const stream = new ReadableStream({ start(controller) { controller.enqueue(large); }, cancel() { cancelled = true; } });
    const responses = normalResponses(); responses[3] = document(stream);
    const requests = [];
    const result = await runPdfWorkerSmoke(fakeFetch(responses, requests));
    assert.equal(result.ok, false); assert.equal(result.checks[3].error, 'BODY_LIMIT'); assert.equal(requests.length, 4); assert.equal(cancelled, true); redacted(result);
  });
});

for (const [name, exception, error] of [
  ['timeout', new DOMException(secretMessage, 'TimeoutError'), 'TIMEOUT'],
  ['network failure', new TypeError(secretMessage), 'NETWORK_ERROR'],
]) test('worker smoke reports ' + name + ' without exception contents', async () => {
  await withConfiguration({}, async () => {
    const requests = [];
    const result = await runPdfWorkerSmoke(fakeFetch([exception], requests));
    assert.equal(result.ok, false); assert.equal(result.checks.length, 1); assert.equal(result.checks[0].error, error); assert.equal(requests.length, 1); redacted(result);
  });
});

test('worker smoke checks health again after both PDFs', async () => {
  await withConfiguration({}, async () => {
    const responses = normalResponses(); responses[5] = health({ status: 'blocked', sandboxRequired: true });
    const requests = [];
    const result = await runPdfWorkerSmoke(fakeFetch(responses, requests));
    assert.equal(result.ok, false); assert.equal(result.checks.length, 6); assert.equal(result.checks[5].error, 'NOT_READY'); assert.equal(requests.length, 6); redacted(result);
  });
});

test('worker smoke CLI rejects arguments and exits nonzero before any network access', () => {
  const guard = `import net from 'node:net'; import tls from 'node:tls'; import {syncBuiltinESMExports} from 'node:module'; const deny=()=>{throw Error('PDF_SMOKE_FORBIDDEN_REAL_FETCH')}; globalThis.fetch=deny; net.Socket.prototype.connect=deny; tls.connect=deny; syncBuiltinESMExports();`;
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(?:Path|PATH|SystemRoot|WINDIR|TMP|TEMP|TMPDIR)$/i.test(key)));
  for (const args of [['--help'], ['--url=https://example.invalid'], ['--token=synthetic'], ['--apply']]) {
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard), fileURLToPath(new URL('./pdf-worker-smoke.mjs', import.meta.url)), ...args], {
      env: { ...environment, NODE_ENV: 'test', PDF_RENDERER_URL: privateUrl, PDF_RENDERER_TOKEN: token }, encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024,
    });
    assert.equal(result.error, undefined); assert.equal(result.status, 1); assert.equal(result.signal, null);
    assert.doesNotMatch(result.stdout + result.stderr, /PDF_SMOKE_FORBIDDEN_REAL_FETCH/);
    const output = result.stdout.trim();
    const parsed = JSON.parse(output.replace(/^PDF_WORKER_SMOKE\s+/, ''));
    assert.equal(parsed.ok, false); assert.deepEqual(parsed.checks, []); assert.equal(parsed.error, 'ARGUMENTS_NOT_SUPPORTED'); redacted(parsed);
  }
});

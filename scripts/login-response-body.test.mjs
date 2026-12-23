import assert from 'node:assert/strict';
import { test, after } from 'node:test';
assert.deepEqual(process.argv.slice(2), [], 'Only isolated synthetic response streams are supported');
const { isolatedLoginCredentialDatabase } = await import('./fixtures/isolated-login-credential-limit.mjs');
const runtime = await isolatedLoginCredentialDatabase('module'); after(() => runtime.close());
const { readLoginResponseJson, readLoginResponseText, discardLoginResponseBody } = await import('../dist/core/security/login-response-body.js');
const encoder = new TextEncoder(), closed = error => error.status === 503 && !error.message.includes('SYNTHETIC_PRIVATE');

test('login JSON is consumed once across UTF8 chunks, preserving valid payloads and exact byte limit', async () => {
  const text = JSON.stringify({ message: 'Autenticación válida' }), bytes = encoder.encode(text);
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 29)); c.enqueue(bytes.slice(29)); c.close(); } }));
  assert.deepEqual(await readLoginResponseJson(response, new AbortController().signal, bytes.length), JSON.parse(text));
  assert.equal(response.bodyUsed, true); assert.equal(response.body.locked, false); runtime.assertClean();
});
test('actual bytes cap the body even with a false small Content-Length', async () => {
  let cancelled = 0;
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(encoder.encode(' '.repeat(17))); }, cancel() { cancelled++; } }), { headers: { 'Content-Length': '1' } });
  await assert.rejects(readLoginResponseJson(response, new AbortController().signal, 16), closed);
  assert.equal(cancelled, 1); assert.equal(response.body.locked, false);
});
test('a pending body read rejects promptly when its real signal aborts after headers', async () => {
  let cancelled = 0; const controller = new AbortController();
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(encoder.encode('{')); }, cancel() { cancelled++; } }));
  const pending = readLoginResponseJson(response, controller.signal, 16); controller.abort(Error('SYNTHETIC_PRIVATE'));
  await assert.rejects(pending, closed); assert.equal(cancelled, 1); assert.equal(response.body.locked, false);
});
test('abort already signalled cancels unread response without exposing its reason', async () => {
  let cancelled = 0; const controller = new AbortController(); controller.abort(Error('SYNTHETIC_PRIVATE'));
  const response = new Response(new ReadableStream({ cancel() { cancelled++; } }));
  await assert.rejects(readLoginResponseJson(response, controller.signal, 16), closed); assert.equal(cancelled, 1);
});
test('a never-settling cancellation hook cannot hold an aborted read open', { timeout: 1500 }, async () => {
  let cancelled = 0; const controller = new AbortController();
  const response = new Response(new ReadableStream({ cancel() { cancelled++; return new Promise(() => {}); } }));
  const pending = readLoginResponseJson(response, controller.signal, 16); controller.abort();
  await assert.rejects(pending, closed); assert.equal(cancelled, 1);
});
test('throwing cancel and malformed complete JSON preserve prompt rejection and release the lock', async () => {
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(encoder.encode('x'.repeat(17))); }, cancel() { throw Error('SYNTHETIC_PRIVATE'); } }));
  await assert.rejects(readLoginResponseJson(response, new AbortController().signal, 16), closed);
  const malformed = new Response('{bad'); await assert.rejects(readLoginResponseJson(malformed, new AbortController().signal, 16), SyntaxError);
  assert.equal(malformed.body.locked, false);
});
test('listeners are removed after EOF and cancellation, and chunks never restart the caller deadline', async () => {
  const controller = new AbortController(), signal = controller.signal, add = signal.addEventListener.bind(signal), remove = signal.removeEventListener.bind(signal); let adds = 0, removes = 0;
  signal.addEventListener = (...args) => { adds++; return add(...args); }; signal.removeEventListener = (...args) => { removes++; return remove(...args); };
  await readLoginResponseJson(Response.json({ ok: true }), signal, 32); assert.equal(adds, 1); assert.equal(removes, 1);
  let stream; const response = new Response(new ReadableStream({ start(c) { stream = c; } }));
  const pending = readLoginResponseJson(response, signal, 32); stream.enqueue(encoder.encode('{')); stream.enqueue(encoder.encode('"ok":')); controller.abort();
  await assert.rejects(pending, closed); assert.equal(adds, 2); assert.equal(removes, 2);
});
test('ignored logout and non-OK bodies are cancelled without awaiting provider EOF or cancel hook', () => {
  let cancelled = 0; discardLoginResponseBody(new Response(new ReadableStream({ cancel() { cancelled++; return new Promise(() => {}); } })));
  assert.equal(cancelled, 1); discardLoginResponseBody(new Response(null, { status: 204 })); runtime.assertClean();
});
test('bounded text preserves empty minimal write responses while JSON still requires a complete document', async () => {
  const signal = new AbortController().signal;
  for (const status of [201, 204]) assert.equal(await readLoginResponseText(new Response(null, { status }), signal, 16), '');
  await assert.rejects(readLoginResponseJson(new Response(null, { status: 204 }), signal, 16), SyntaxError);
});
test('many small chunks use bounded storage and preserve the byte cap without a reaction per chunk', async () => {
  let at = 0; const response = new Response(new ReadableStream({ pull(c) { if (at++ < 12000) c.enqueue(encoder.encode(' ')); else { c.enqueue(encoder.encode('{}')); c.close(); } } }));
  assert.deepEqual(await readLoginResponseJson(response, new AbortController().signal, 16384), {}); assert.equal(response.body.locked, false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, request as httpRequest } from 'node:http';
assert.deepEqual(process.argv.slice(2), [], 'Only synthetic loopback response bodies are supported');
const { isolatedLoginCredentialDatabase } = await import('./fixtures/isolated-login-credential-limit.mjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function close(server) { server?.closeAllConnections?.(); if (server?.listening) await new Promise(resolve => server.close(resolve)); }

test('real ERP login deadlines include response bodies after HTTP200 headers', { timeout: 90000 }, async t => {
  const runtime = await isolatedLoginCredentialDatabase('http'), db = runtime.db, calls = [], unexpected = [], logs = { stdout: '', stderr: '' }, bodies = [];
  let upstream, mode = 'success', serial = 0;
  t.after(async () => { await runtime.stopReplicas(); await close(upstream); await runtime.close(); });
  const count = path => calls.filter(c => c.path === path).length;
  const paths = { reserve: '/rest/v1/rpc/security_reserve_login_credential_attempt', finish: '/rest/v1/rpc/security_finish_login_credential_attempt', auth: '/auth/v1/token', logout: '/auth/v1/logout', erp: '/rest/v1/rpc/security_register_login' };
  function provider(email) {
    const uid = '11111111-1111-4111-8111-111111111111', sid = '22222222-2222-4222-8222-' + String(++serial).padStart(12, '0');
    return { access_token: 'header.' + Buffer.from(JSON.stringify({ sub: uid, session_id: sid, exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.signature', refresh_token: 'fake-refresh', user: { id: uid, email } };
  }
  function hold(res, kind, status = 200) {
    const body = { kind, closed: false, started: Date.now() }; bodies.push(body);
    res.on('close', () => { body.closed = true; body.closedAt = Date.now(); });
    res.writeHead(status); res.flushHeaders(); res.write('{');
  }
  upstream = createServer(async (req, res) => { try {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const target = new URL(req.url, 'http://fixture'), path = target.pathname, body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    calls.push({ path, body }); res.setHeader('Content-Type', 'application/json');
    const reply = (value, padding = 0) => { res.writeHead(200); res.end(' '.repeat(padding) + JSON.stringify(value)); };
    if (path === paths.reserve || path === paths.finish) {
      assert.equal(req.method, 'POST'); assert.equal(req.headers.apikey, 'fake-service'); assert.equal(req.headers.authorization, 'Bearer fake-service');
      const reserve = path === paths.reserve, kind = reserve ? 'reserve' : 'finish';
      const result = (await db.query(reserve ? 'select public.security_reserve_login_credential_attempt($1,$2,$3)result' : 'select public.security_finish_login_credential_attempt($1,$2)result', reserve ? [body.p_request_id, body.p_pair_digest, body.p_ip_digest] : [body.p_request_id, body.p_success])).rows[0].result;
      if (mode === kind + '-body') return hold(res, kind);
      if (mode === kind + '-cap') return reply(result, 16 * 1024);
      if (mode === 'logout-body' && !reserve) return reply({ ...result, status: 'rejected' });
      return reply(result);
    }
    if (path === paths.auth) {
      assert.equal(req.headers.apikey, 'fake-service'); assert.equal(target.search, '?grant_type=password');
      if (mode === 'auth-body' || mode === 'auth-abort') return hold(res, 'auth');
      return reply(provider(body.email), mode === 'auth-cap' ? 256 * 1024 : 0);
    }
    if (path === paths.logout) {
      assert.equal(req.headers.apikey, 'fake-public'); assert.match(req.headers.authorization, /^Bearer header\./);
      if (mode === 'logout-body') return hold(res, 'logout');
      res.writeHead(204); res.end(); return;
    }
    if (path === paths.erp) {
      if (mode === 'erp-body') return hold(res, 'erp');
      const value = { userId: 1, expiresAt: new Date(Date.now() + 900000).toISOString() };
      if (mode === 'shared-budget') { setTimeout(() => reply(value), 650); return; }
      return reply(value, mode === 'erp-cap' ? 16 * 1024 : 0);
    }
    if (path === '/rest/v1/password_history') {
      if (req.method === 'GET') {
        if (mode === 'history-body' || mode === 'shared-budget') return hold(res, 'history');
        if (mode === 'history-post-body' || mode.startsWith('minimal-')) return reply([]);
        return reply([{ history_id: 1 }], mode === 'history-cap' ? 16 * 1024 : 0);
      }
      assert.equal(req.method, 'POST'); assert.equal(req.headers.prefer, 'return=minimal'); assert.equal(body.user_id, 1); assert.match(body.password_hash, /^scrypt\$/);
      if (mode === 'history-post-body') return hold(res, 'history-post', 201);
      assert.ok(['minimal-201', 'minimal-204'].includes(mode)); res.writeHead(Number(mode.slice(8))); res.end(); return;
    }
    unexpected.push(path); res.writeHead(500); res.end('{}');
  } catch (error) { unexpected.push(error.message); if (!res.destroyed) { res.writeHead(500); res.end('{}'); } } });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve)); runtime.registerPort('upstream', upstream.address().port);
  const reservation = createServer(); await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port; await close(reservation); runtime.registerPort('replica', port);
  const { child } = await runtime.spawnReplica(port, upstream.address().port, { requestTimeoutMs: 1000 });
  child.stdout.on('data', part => { logs.stdout = (logs.stdout + part).slice(-64000); }); child.stderr.on('data', part => { logs.stderr = (logs.stderr + part).slice(-64000); });
  function request(path, email, detached = false) {
    const data = Buffer.from(JSON.stringify({ email, password: 'synthetic-existing-password', deviceToken: 'synthetic-device-token-long-enough' }));
    let client; const pending = new Promise((resolve, reject) => {
      client = httpRequest({ hostname: '127.0.0.1', port, path, method: path === '/api/health' ? 'GET' : 'POST', agent: false, headers: path === '/api/health' ? {} : { Origin: 'http://127.0.0.1:' + port, 'Content-Type': 'application/json', 'Content-Length': data.length } }, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() })); res.on('error', reject);
      }); client.on('error', reject); client.setTimeout(path === '/api/health' ? 1000 : 16000, () => client.destroy(Error('Synthetic bounded request timeout'))); client.end(path === '/api/health' ? undefined : data);
    });
    return detached ? { client, pending } : pending;
  }
  let ready = false, lastHealth; const startup = Date.now() + 15000;
  while (Date.now() < startup && child.exitCode === null) { try { lastHealth = await request('/api/health'); if (lastHealth.status === 200) { ready = true; break; } } catch (error) { lastHealth = error.message; } await delay(50); }
  assert.ok(ready, JSON.stringify({ lastHealth, exit: child.exitCode, logs }));
  const login = email => request('/api/auth/login', email);
  function closed(response) { assert.equal(response.status, 503); assert.equal(response.headers['set-cookie'], undefined); assert.doesNotMatch(response.text, /accessToken|fake-refresh|SYNTHETIC_PRIVATE/); }
  async function waitClosed(start) { for (let n = 0; n < 100 && bodies.slice(start).some(body => !body.closed); n++) await delay(10); assert.ok(bodies.slice(start).every(body => body.closed), 'Consumer cancellation must close held upstream bodies'); }
  for (const kind of ['reserve', 'finish']) await t.test(kind + '200 headers with suspended body obey two fixed five-second deadlines', async () => {
    mode = kind + '-body'; const start = Date.now(), before = calls.length, bodiesBefore = bodies.length, erp = count(paths.erp), auth = count(paths.auth), logout = count(paths.logout);
    closed(await login(kind + '-body@example.invalid')); const elapsed = Date.now() - start;
    assert.ok(elapsed >= 9000 && elapsed < 14000, 'Two control attempts remain bounded: ' + elapsed); await waitClosed(bodiesBefore);
    const controls = calls.slice(before).filter(call => call.path === paths[kind]); assert.equal(controls.length, 2); assert.equal(new Set(controls.map(call => call.body.p_request_id)).size, 1); assert.equal(count(paths.erp), erp);
    if (kind === 'reserve') assert.equal(count(paths.auth), auth);
    else { assert.equal(count(paths.logout), logout + 1); assert.ok(controls.every(call => call.body.p_success)); }
  });
  await t.test('Auth200 headers with suspended body use the existing configured timeout for the whole response', async () => {
    mode = 'auth-body'; const start = Date.now(), before = bodies.length, callsBefore = calls.length, erp = count(paths.erp), logout = count(paths.logout);
    closed(await login('auth-body@example.invalid')); const elapsed = Date.now() - start;
    assert.ok(elapsed >= 800 && elapsed < 3500, 'Configured one-second Auth deadline includes body: ' + elapsed); await waitClosed(before);
    assert.equal(count(paths.erp), erp); assert.equal(count(paths.logout), logout); assert.equal(calls.slice(callsBefore).find(call => call.path === paths.finish).body.p_success, false);
  });
  await t.test('valid oversized JSON is rejected by actual byte caps without ERP, tokens or cookies', async () => {
    for (const kind of ['reserve', 'finish', 'auth']) { mode = kind + '-cap'; const erp = count(paths.erp); closed(await login(kind + '-cap@example.invalid')); assert.equal(count(paths.erp), erp); }
  });
  await t.test('real HTTP client abort after Auth headers cancels the body and completes failure in an independent control context', async () => {
    mode = 'auth-abort'; const before = bodies.length, controls = count(paths.finish), erp = count(paths.erp);
    const { client, pending } = request('/api/auth/login', 'auth-abort@example.invalid', true); const observed = pending.then(() => 'response', () => 'aborted');
    for (let n = 0; n < 200 && bodies.length === before; n++) await delay(10); assert.equal(bodies.length, before + 1); client.destroy(); assert.equal(await observed, 'aborted');
    await waitClosed(before); for (let n = 0; n < 200 && count(paths.finish) === controls; n++) await delay(10);
    assert.equal(count(paths.finish), controls + 1); assert.equal(calls.filter(call => call.path === paths.finish).at(-1).body.p_success, false); assert.equal(count(paths.erp), erp);
  });
  await t.test('compensating logout discards an unfinished200 body without waiting for its EOF', async () => {
    mode = 'logout-body'; const before = bodies.length, start = Date.now(), erp = count(paths.erp), logout = count(paths.logout);
    closed(await login('logout-body@example.invalid')); assert.ok(Date.now() - start < 2500); assert.equal(count(paths.logout), logout + 1); assert.equal(count(paths.erp), erp); await waitClosed(before);
  });
  for (const kind of ['erp', 'history', 'history-post']) await t.test(kind + ' held body is bounded after confirmed credentials and revokes Auth before503', async () => {
    mode = kind + '-body'; const start = Date.now(), before = bodies.length, callsBefore = calls.length, logout = count(paths.logout);
    closed(await login(kind + '-body@example.invalid')); const elapsed = Date.now() - start;
    assert.ok(elapsed >= 800 && elapsed < 3000, 'Post-confirmation remote body is bounded: ' + elapsed); await waitClosed(before);
    assert.equal(count(paths.logout), logout + 1); const finish = calls.slice(callsBefore).filter(call => call.path === paths.finish); assert.equal(finish.length, 1); assert.equal(finish[0].body.p_success, true);
  });
  await t.test('ERP and history share one aggregate remote budget rather than receiving a fresh deadline each', async () => {
    mode = 'shared-budget'; const start = Date.now(), before = bodies.length, logout = count(paths.logout);
    closed(await login('shared-budget@example.invalid')); const elapsed = Date.now() - start;
    assert.ok(elapsed >= 800 && elapsed < 1500, 'ERP header delay plus history body stay in one second: ' + elapsed); await waitClosed(before); assert.equal(count(paths.logout), logout + 1);
  });
  await t.test('post-confirmation ERP and history byte caps reject without returning tokens or cookies', async () => {
    for (const kind of ['erp', 'history']) { mode = kind + '-cap'; const logout = count(paths.logout); closed(await login(kind + '-cap@example.invalid')); assert.equal(count(paths.logout), logout + 1); }
  });
  await t.test('empty history GET still writes password history and accepts minimal empty201 and204', async () => {
    for (const status of [201, 204]) { mode = 'minimal-' + status; const response = await login('minimal-' + status + '@example.invalid'); assert.equal(response.status, 200); assert.match(JSON.parse(response.text).accessToken, /^header\./); assert.match(response.headers['set-cookie'].join(';'), /HttpOnly; SameSite=Strict/); }
  });
  await t.test('complete valid bodies retain successful login, cookie contract and healthy ERP after all cancellations', async () => {
    mode = 'success'; const response = await login('body-success@example.invalid'); assert.equal(response.status, 200); assert.match(JSON.parse(response.text).accessToken, /^header\./); assert.match(response.headers['set-cookie'].join(';'), /HttpOnly; SameSite=Strict/);
    assert.equal((await request('/api/health')).status, 200); assert.deepEqual(unexpected, []); assert.doesNotMatch(logs.stderr, /M01_LOGIN_CREDENTIAL_BLOCKED:|SYNTHETIC_PRIVATE/); runtime.assertClean();
  });
});

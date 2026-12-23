import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitUntilReady(baseUrl, process) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (process.exitCode !== null) throw new Error(`El servidor de prueba finalizó con código ${process.exitCode}.`);
    try {
      const response = await fetch(baseUrl, { signal: AbortSignal.timeout(500) });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('El servidor de prueba no inició a tiempo.');
}

test('entrega estáticos comprimidos, revalidables y con rango para video', { timeout: 20_000 }, async t => {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['dist/server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), DISABLE_BACKGROUND_JOBS: 'true' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let diagnostics = '';
  child.stdout.on('data', chunk => { diagnostics += chunk; });
  child.stderr.on('data', chunk => { diagnostics += chunk; });
  t.after(() => child.kill());

  try {
    await waitUntilReady(baseUrl, child);

    const asset = await fetch(`${baseUrl}/app.js?v=performance-test`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('content-encoding'), 'gzip');
    assert.match(asset.headers.get('cache-control') ?? '', /immutable/);
    assert.match(asset.headers.get('vary') ?? '', /Accept-Encoding/i);
    const etag = asset.headers.get('etag');
    assert.ok(etag);
    assert.match(await asset.text(), /createApp/);

    const unchanged = await fetch(`${baseUrl}/app.js?v=performance-test`, { headers: { 'If-None-Match': etag } });
    assert.equal(unchanged.status, 304);

    const head = await fetch(`${baseUrl}/styles.css`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.ok(Number(head.headers.get('content-length')) > 0);
    assert.equal((await head.arrayBuffer()).byteLength, 0);

    const videoRange = await fetch(`${baseUrl}/nexo-login.mp4`, { headers: { Range: 'bytes=0-1023' } });
    assert.equal(videoRange.status, 206);
    assert.equal(videoRange.headers.get('accept-ranges'), 'bytes');
    assert.match(videoRange.headers.get('content-range') ?? '', /^bytes 0-1023\//);
    assert.equal((await videoRange.arrayBuffer()).byteLength, 1024);

    const suffixRange = await fetch(`${baseUrl}/nexo-login.mp4`, { headers: { Range: 'bytes=-128' } });
    assert.equal(suffixRange.status, 206);
    assert.equal((await suffixRange.arrayBuffer()).byteLength, 128);

    const report = await fetch(`${baseUrl}/accounting-reports.html`);
    assert.equal(report.status, 200);
    const reportHtml = await report.text();
    assert.match(reportHtml, /inside-erp-workspace/);
    for (const path of ['index.html', 'supplier-payments.html', 'accounting-reports.html']) {
      const page = await fetch(baseUrl + '/' + path);
      assert.equal(page.status, 200);assert.match(page.headers.get('content-type') ?? '', /^text\/html; charset=utf-8$/);assert.equal(page.headers.get('cache-control'), 'no-cache, must-revalidate');
      const bytes = Buffer.from(await page.arrayBuffer()), raw = readFileSync('public/' + path), html = bytes.toString('utf8');
      assert.equal(bytes.subarray(0,3).equals(Buffer.from([239,187,191])), raw.subarray(0,3).equals(Buffer.from([239,187,191])));
      const styles = [...html.matchAll(/href="([^"]*gentia-page-header\.css[^"]*)"/g)].map(match => new URL(match[1],baseUrl));
      assert.equal(styles.length,1);assert.equal(styles[0].origin,baseUrl);assert.equal(styles[0].pathname,'/gentia-page-header.css');assert.equal(styles[0].search,'?v=20261222-header-hidden');assert.equal(styles[0].hash,'');
      const css = await fetch(styles[0]);assert.equal(css.status,200);assert.equal(css.headers.get('content-type'),'text/css; charset=utf-8');assert.equal(css.headers.get('cache-control'),'public, max-age=604800, immutable');assert.equal(await css.text(),readFileSync('public/gentia-page-header.css','utf8'));assert.ok(css.headers.get('etag'));
    }
    const i18nPath = reportHtml.match(/src="(\/i18n\.js\?v=[^"]+)"/)?.[1];
    assert.ok(i18nPath);

    const i18n = await fetch(`${baseUrl}${i18nPath}`);
    assert.equal(i18n.status, 200);
    assert.match(i18n.headers.get('cache-control') ?? '', /immutable/);
    assert.match(await i18n.text(), /class GentiaI18n/);

    for (const locale of ['es', 'en', 'pt']) {
      const dictionary = await fetch(`${baseUrl}/locales/${locale}.json?v=20261029-i18n`);
      assert.equal(dictionary.status, 200);
      assert.equal((await dictionary.json()).meta.locale, locale);
      for (const bundle of ['operations', 'reports', 'admin', 'business']) {
        const fragment = await fetch(`${baseUrl}/locales/modules/${bundle}/${locale}.json?v=20261029-i18n`);
        assert.equal(fragment.status, 200, `${bundle}/${locale} debe publicarse con los estáticos.`);
      }
    }

    const oversizedStatus = await new Promise((resolve, reject) => {
      const target = new URL('/api/auth/login', baseUrl);
      const request = httpRequest(target, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(9 * 1024 * 1024) } }, response => {
        response.resume();
        response.once('end', () => resolve(response.statusCode));
      });
      request.once('error', reject);
      request.end();
    });
    assert.equal(oversizedStatus, 413);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : error}\n${diagnostics}`);
  }
});

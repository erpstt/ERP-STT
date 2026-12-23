// Operator-only synthetic check. Never loads .env, business records, documents or mail.
import { pathToFileURL } from 'node:url';
import { pdfRendererConfig } from '../dist/core/security/pdf-renderer.js';

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_HEALTH_BYTES = 4_096;
const MAX_PDF_BYTES = 24 * 1024 * 1024;
const SYNTHETIC_HTML = '<!doctype html><html><head><meta charset="utf-8"></head><body><h1>GENTIA PDF worker smoke</h1><p>Contenido sintetico de prueba.</p><table><tr><td>10.00</td></tr></table></body></html>';

class SmokeFailure extends Error {
  constructor(code) { super(code); this.code = code; }
}

function category(error, timedOut) {
  if (error instanceof SmokeFailure) return error.code;
  if (timedOut || error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'TIMEOUT';
  if (error instanceof TypeError || ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(error?.cause?.code)) return 'NETWORK_ERROR';
  return 'INTERNAL_ERROR';
}

const mime = response => response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();

async function readLimited(response, maximum) {
  if (Number(response.headers.get('content-length') ?? 0) > maximum) throw new SmokeFailure('BODY_LIMIT');
  if (!response.body) throw new SmokeFailure('INVALID_BODY');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw new SmokeFailure('BODY_LIMIT');
      }
      chunks.push(item.value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}

async function verifyHealth(response) {
  if (response.status !== 200) throw new SmokeFailure('HTTP_STATUS');
  if (mime(response) !== 'application/json') throw new SmokeFailure('INVALID_MIME');
  let body;
  try { body = JSON.parse((await readLimited(response, MAX_HEALTH_BYTES)).toString('utf8')); }
  catch (error) {
    if (error instanceof SyntaxError) throw new SmokeFailure('INVALID_HEALTH');
    throw error;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.status !== 'ready') throw new SmokeFailure('NOT_READY');
  if (body.sandboxRequired !== true) throw new SmokeFailure('SANDBOX_REQUIRED');
  return {};
}

async function verifyPdf(response) {
  if (response.status !== 200) throw new SmokeFailure('HTTP_STATUS');
  if (mime(response) !== 'application/pdf') throw new SmokeFailure('INVALID_MIME');
  const bytes = await readLimited(response, MAX_PDF_BYTES);
  if (bytes.subarray(0, 4).toString() !== '%PDF') throw new SmokeFailure('INVALID_PDF');
  return { bytes: bytes.length };
}

/** The sole injected dependency is fetch for isolated tests; the destination and token always use the validated operator configuration. */
export async function runPdfWorkerSmoke(fetchImpl = globalThis.fetch) {
  let configuration;
  try { configuration = pdfRendererConfig(); }
  catch { return { ok: false, checks: [], error: 'CONFIGURATION_INVALID' }; }
  if (!configuration) return { ok: false, checks: [], error: 'CONFIGURATION_MISSING' };
  if (typeof fetchImpl !== 'function') return { ok: false, checks: [], error: 'INTERNAL_ERROR' };

  const checks = [], healthUrl = new URL('/health', configuration.url);
  const authorizedHeaders = { Authorization: `Bearer ${configuration.token}`, 'Content-Type': 'application/json' };
  async function request(check, url, init, verify) {
    const controller = new AbortController();
    let timedOut = false, response;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT_MS);
    try {
      response = await fetchImpl(url, { ...init, redirect: 'error', signal: controller.signal });
      const details = await verify(response);
      return { check, ok: true, status: response.status, ...details };
    } catch (error) {
      return { check, ok: false, ...(Number.isInteger(response?.status) ? { status: response.status } : {}), error: category(error, timedOut) };
    } finally {
      // Discard error bodies without logging provider text or private headers.
      if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
      clearTimeout(timer);
    }
  }
  const expectStatus = status => async response => {
    if (response.status !== status) throw new SmokeFailure('HTTP_STATUS');
    return {};
  };
  const operations = [
    ['health-before', healthUrl, { method: 'GET' }, verifyHealth],
    ['unauthenticated', configuration.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, expectStatus(401)],
    ['invalid-json', configuration.url, { method: 'POST', headers: authorizedHeaders, body: '{' }, expectStatus(400)],
    ['render-1', configuration.url, { method: 'POST', headers: authorizedHeaders, body: JSON.stringify({ html: SYNTHETIC_HTML }) }, verifyPdf],
    ['render-2', configuration.url, { method: 'POST', headers: authorizedHeaders, body: JSON.stringify({ html: SYNTHETIC_HTML }) }, verifyPdf],
    ['health-after', healthUrl, { method: 'GET' }, verifyHealth],
  ];
  for (const operation of operations) {
    const result = await request(...operation);
    checks.push(result);
    if (!result.ok) return { ok: false, checks };
  }
  return { ok: true, checks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let report;
  if (process.argv.length !== 2) report = { ok: false, checks: [], error: 'ARGUMENTS_NOT_SUPPORTED' };
  else {
    try { report = await runPdfWorkerSmoke(); }
    catch { report = { ok: false, checks: [], error: 'INTERNAL_ERROR' }; }
  }
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}

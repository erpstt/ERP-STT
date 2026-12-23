// Test-only boundary for legacy FX operators. Never import from application code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import ts from 'typescript';

const osKeys = /^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i;
const prefix = 'p176-fx-operator-';
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const sourceFiles = {
  alert: 'src/modules/configuration-catalogs/services/exchange-rate-alert.service.ts',
  peru: 'src/modules/configuration-catalogs/services/peru-exchange-rate.service.ts',
  rateSecurity: 'src/modules/configuration-catalogs/rate-security.service.ts',
  officialTransport: 'src/modules/configuration-catalogs/services/official-fx-transport.ts',
  smtpStatus: 'src/modules/notifications/email-notification.service.ts',
};
export const syntheticFxConfig = Object.freeze({
  SUPABASE_URL: 'https://p176-fx.invalid', SUPABASE_ANON_KEY: 'fake-public',
  SUPABASE_SERVICE_ROLE_KEY: 'fake-service', SMTP_HOST: 'smtp.p176.invalid',
  SMTP_PORT: '587', SMTP_FROM: 'fx@example.invalid', SMTP_USER: 'fake-user',
  SMTP_PASSWORD: 'fake-mail', EMAIL_NOTIFICATIONS_ENABLED: 'true',
  DISABLE_BACKGROUND_JOBS: 'true', NODE_ENV: 'test',
});
export const syntheticFxAuthorization = 'Bearer fixture.' + Buffer.from(JSON.stringify({
  sub: 'p176-synthetic-user', session_id: 'p176-synthetic-session',
})).toString('base64url') + '.fixture';
const inside = (parent, target) => {
  const relative = path.relative(parent, target);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const envPath = value => /(?:^|\/)\.env(?:\.[^/]*)?$/i.test(String(value instanceof URL ? fileURLToPath(value) : value).replaceAll('\\', '/'));

export async function isolatedFxOperatorRuntime() {
  const workspace = await fsp.realpath(root); assert.equal(workspace, root);
  const namedBase = path.join(workspace, '.local-tools');
  try { const item = await fsp.lstat(namedBase); assert.ok(item.isDirectory() && !item.isSymbolicLink()); }
  catch (error) { if (error.code !== 'ENOENT') throw error; await fsp.mkdir(namedBase); }
  const base = await fsp.realpath(namedBase); assert.equal(base, namedBase);
  const directory = await fsp.realpath(await fsp.mkdtemp(path.join(base, prefix)));
  assert.equal(path.dirname(directory), base); assert.ok(inside(workspace, directory));
  assert.deepEqual(await fsp.readdir(directory), []);
  const originalCwd = process.cwd();
  const cleanup = async () => {
    process.chdir(originalCwd);
    assert.equal(await fsp.realpath(workspace), workspace); assert.equal(await fsp.realpath(namedBase), base);
    const item = await fsp.lstat(directory), target = await fsp.realpath(directory);
    assert.ok(item.isDirectory() && !item.isSymbolicLink()); assert.equal(target, directory);
    assert.equal(path.dirname(target), base); assert.ok(inside(workspace, target) && path.basename(target).startsWith(prefix));
    assert.deepEqual(await fsp.readdir(target), []); await fsp.rmdir(target);
  };
  try {
  const allowed = {};
  for (const key of Object.keys(process.env)) if (osKeys.test(key)) allowed[key] = process.env[key];
  if (process.env.NODE_TEST_CONTEXT === 'child-v8') allowed.NODE_TEST_CONTEXT = 'child-v8';
  process.env = { ...allowed, ...syntheticFxConfig }; process.chdir(directory);
  const attempts = new Set();
  const deny = kind => {
    attempts.add(kind); process.stderr.write('P176_FX_BLOCKED:' + kind + '\n');
    throw Object.assign(Error('P176_FX_FORBIDDEN_IO'), { code: 'P176_FX_FORBIDDEN_IO' });
  };
  process.loadEnvFile = () => deny('environment-file');
  for (const name of ['readFile', 'readFileSync', 'open', 'openSync', 'createReadStream']) {
    const original = fs[name]; fs[name] = function (value, ...args) { if (envPath(value)) return deny('environment-file'); return original.call(this, value, ...args); };
  }
  for (const name of ['readFile', 'open']) {
    const original = fsp[name]; fsp[name] = function (value, ...args) { if (envPath(value)) return deny('environment-file'); return original.call(this, value, ...args); };
  }
  net.Socket.prototype.connect = () => deny('network'); net.Server.prototype.listen = () => deny('network');
  for (const name of ['connect', 'createConnection', 'createServer']) net[name] = () => deny('network');
  tls.connect = () => deny('network');
  for (const owner of [http, https]) for (const name of ['request', 'get']) owner[name] = () => deny('network');
  for (const owner of [dns, dns.promises]) {
    for (const name of Object.getOwnPropertyNames(owner)) if (/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name) && typeof owner[name] === 'function') owner[name] = () => deny('dns');
    const Resolver = owner.Resolver;
    for (const name of Object.getOwnPropertyNames(Resolver.prototype)) if (/^(?:lookup|lookupService|reverse|resolve.*)$/.test(name) && typeof Resolver.prototype[name] === 'function') Resolver.prototype[name] = () => deny('dns');
    owner.Resolver = class { constructor() { deny('dns'); } };
  }
  for (const name of ['connect', 'send']) dgram.Socket.prototype[name] = () => deny('network');
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) childProcess[name] = () => deny('child-process');
  if (typeof process.execve === 'function') process.execve = () => deny('child-process');
  globalThis.fetch = () => deny('fetch'); globalThis.WebSocket = class { constructor() { deny('browser'); } };
  syncBuiltinESMExports();
  registerHooks({ resolve(specifier, context, next) {
    if (/^(?:pg|postgres|dotenv|nodemailer)(?:\/|$)|^@supabase\//.test(specifier)) return deny('database-mail-env-import');
    if (/^(?:node:)?worker_threads$|^(?:playwright(?:-core)?|puppeteer(?:-core)?|@playwright\/test)(?:\/|$)/.test(specifier)) return deny('browser-worker-import');
    const result = next(specifier, context), url = result.url.replaceAll('\\', '/');
    if (/\/node_modules\/(?:pg|postgres|dotenv|nodemailer|playwright(?:-core)?|puppeteer(?:-core)?)\/|\/node_modules\/@(?:supabase|playwright)\//.test(url)) return deny('database-mail-env-import');
    return result;
  } });
  process.on('exit', () => { if (attempts.size) { process.stderr.write('P176_FX_BLOCKED:forbidden-io\n'); process.exitCode = 86; } });

  const source = {};
  for (const [name, relative] of Object.entries(sourceFiles)) {
    const absolute = path.join(workspace, relative), item = await fsp.lstat(absolute);
    assert.ok(item.isFile() && !item.isSymbolicLink()); assert.equal(await fsp.realpath(absolute), absolute);
    source[name] = await fsp.readFile(absolute, 'utf8');
    assert.equal(ts.createSourceFile(relative, source[name], ts.ScriptTarget.Latest, true).parseDiagnostics.length, 0);
  }
  const smtpAst = ts.createSourceFile(sourceFiles.smtpStatus, source.smtpStatus, ts.ScriptTarget.Latest, true);
  const statusNode = smtpAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'smtpStatus');
  assert.ok(statusNode, 'The current SMTP status function must be present');
  const smtpStatusSource = statusNode.getText(smtpAst);
  function createRuntime(kind) {
    const configuration = { ...syntheticFxConfig }, requests = [], mails = [], transports = [], waits = [], logs = [];
    let handler, transportResult = { accepted: ['fx@example.invalid'], messageId: 'synthetic' }, transportError;
    const recordRequest = async (url, init = {}) => {
      const target = new URL(String(url)), headers = new Headers(init.headers), method = init.method ?? 'GET';
      if (target.origin !== syntheticFxConfig.SUPABASE_URL || target.username || target.password || target.hash) return deny('mock-target');
      const permitted = new Set(['/rest/v1/roles', '/rest/v1/user_roles', '/rest/v1/users', '/rest/v1/exchange_rate_update_incidents', '/rest/v1/currencies', '/rest/v1/user_company_sessions', '/rest/v1/subsidiaries']);
      if (!permitted.has(target.pathname) || !['GET', 'POST', 'PATCH'].includes(method)) return deny('mock-request');
      if (target.pathname === '/rest/v1/exchange_rate_update_incidents') {
        if (!['POST', 'PATCH'].includes(method)) return deny('incident-method');
      } else if (method !== 'GET' || init.body !== undefined) return deny('lookup-method');
      const request = { kind: target.pathname.slice('/rest/v1/'.length), url: target, method, headers, body: init.body === undefined ? undefined : JSON.parse(init.body) };
      requests.push(request); if (!handler) return deny('missing-mock');
      const result = await handler(request); if (!(result instanceof Response)) return deny('mock-response'); return result;
    };
    const officialRequest = async (url, init = {}) => {
      const target = new URL(String(url));
      if (kind !== 'peru' || target.search || target.hash || target.username || target.password) return deny('provider-target');
      const headers = new Headers(init.headers), method = init.method ?? 'GET';
      let request;
      if (target.origin === 'https://estadisticas.bcrp.gob.pe') {
        const match = /^\/estadisticas\/series\/api\/PD04639PD-PD04640PD\/json\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})\/esp$/.exec(target.pathname);
        if (!match || method !== 'GET' || init.body !== undefined || headers.has('Authorization') || headers.has('apikey')) return deny('provider-request');
        request = { kind: 'provider', country: 'PE', effective: match[2], url: target, method, headers, signal: init.signal };
      } else {
        if (target.origin !== syntheticFxConfig.SUPABASE_URL || target.pathname !== '/functions/v1/official-fx-source' || method !== 'POST') return deny('relay-target');
        if (headers.get('Authorization') !== 'Bearer ' + syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY || headers.get('apikey') !== syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY || headers.get('Content-Type') !== 'application/json') return deny('relay-identity');
        const body = JSON.parse(init.body);
        if (Object.keys(body).sort().join(',') !== 'country,date' || body.country !== 'PE' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) return deny('relay-payload');
        request = { kind: 'relay', url: target, method, headers, body, signal: init.signal };
      }
      requests.push(request); if (!handler) return deny('missing-mock');
      const result = await handler(request); if (!(result instanceof Response)) return deny('mock-response'); return result;
    };
    const rpc = async (auth, name, body) => {
      if (![syntheticFxAuthorization, 'Bearer ' + syntheticFxConfig.SUPABASE_SERVICE_ROLE_KEY].includes(auth) || !['exchange_rate_source_context', 'save_exchange_rate', 'ingest_official_exchange_rate'].includes(name)) return deny('rpc-target');
      const request = { kind: 'rpc', auth, name, body }; requests.push(request); if (!handler) return deny('missing-mock'); return handler(request);
    };
    const mailer = { createTransport(options) {
      const record = { options, closed: false }; transports.push(record);
      return { async sendMail(mail) { mails.push(mail); if (transportError) throw transportError; return transportResult; }, close() { record.closed = true; } };
    } };
    const context = vm.createContext({ URL, Headers, Response, AbortSignal, AbortController, Buffer, Date, Error, TypeError, Promise,
      process: { env: configuration }, console: { error(...args) { logs.push(args); }, log(...args) { logs.push(args); } },
      setTimeout(callback, milliseconds) { waits.push(milliseconds); queueMicrotask(callback); return 0; }, clearTimeout() {},
      fetch: officialRequest, WebSocket: class { constructor() { deny('browser'); } },
    });
    const load = (name, text, dependencies) => {
      const output = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true }, fileName: sourceFiles[name] ?? name, reportDiagnostics: true });
      assert.equal(output.diagnostics?.length ?? 0, 0);
      const module = { exports: {} };
      const require = specifier => Object.hasOwn(dependencies, specifier) ? dependencies[specifier] : deny('unmocked-module');
      const factory = new vm.Script('(function(exports,require,module){\n' + output.outputText + '\n})', { filename: name + '-current-source.js' }).runInContext(context, { timeout: 5000 });
      factory(module.exports, require, module); return module.exports;
    };
    const supabase = { getSupabaseConfig: () => configuration.SUPABASE_URL ? { url: configuration.SUPABASE_URL, anonKey: configuration.SUPABASE_ANON_KEY } : null, fetchSupabase: recordRequest };
    let service;
    if (kind === 'alert') {
      const smtp = load('smtpStatus', smtpStatusSource, {});
      service = load('alert', source.alert, { nodemailer: mailer, '../../../core/database/supabase.client.js': supabase, '../../notifications/email-notification.service.js': smtp });
    } else {
      assert.equal(kind, 'peru');
      const security = load('rateSecurity', source.rateSecurity, { '../security-catalogs/access-admin.service.js': { accessAdminRpc: rpc } });
      const transport = load('officialTransport', source.officialTransport, { '../../../core/database/supabase.client.js': supabase });
      service = load('peru', source.peru, { './official-fx-transport.js': transport, '../rate-security.service.js': security, '../../../core/database/supabase.client.js': supabase });
    }
    return { service, configuration, requests, mails, transports, waits, logs,
      useFetch(value) { assert.equal(typeof value, 'function'); handler = value; },
      transportResult(value) { transportResult = value; }, transportError(value) { transportError = value; },
      assertClean() { assert.equal(attempts.size, 0); },
    };
  }
  return {
    directory, createAlertRuntime: () => createRuntime('alert'), createPeruRuntime: () => createRuntime('peru'),
    assertClean() { assert.equal(attempts.size, 0); },
    async close() {
      await cleanup();
      assert.equal(attempts.size, 0, 'No caught forbidden IO may be hidden');
    },
  };
  } catch (error) { await cleanup(); throw error; }
}

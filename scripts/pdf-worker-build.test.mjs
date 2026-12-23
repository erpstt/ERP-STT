import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(import.meta.url);
const dependencyDirectory = await realpath(dirname(dirname(require.resolve('typescript/package.json'))));
const rendererPath = 'src/core/security/pdf-renderer.ts';
const outputPath = 'dist/core/security/pdf-renderer.js';
const projectPath = 'services/pdf-renderer/tsconfig.json';

// Compiler and import checks receive no ERP credentials, loader options or browser
// configuration. The child tripwire rejects accidental execution of live I/O.
const childEnvironment = () => {
  const allowed = /^(?:Path|PATH|SystemRoot|WINDIR|TMP|TEMP|TMPDIR)$/i;
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key))),
    NODE_ENV: 'test', DISABLE_BACKGROUND_JOBS: 'true', EMAIL_NOTIFICATIONS_ENABLED: 'false' };
};
const tripwire = `
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import dns from 'node:dns';
import child from 'node:child_process';
const deny = () => { throw Error('PDF_BUILD_FORBIDDEN_IO'); };
for (const name of ['connect','createConnection','createServer']) net[name] = deny;
net.Socket.prototype.connect = deny;
net.Server.prototype.listen = deny;
for (const module of [http, https]) for (const name of ['request','get']) module[name] = deny;
tls.connect = deny;
for (const name of ['lookup','resolve','resolve4','resolve6','reverse']) dns[name] = deny;
for (const name of ['lookup','resolve','resolve4','resolve6','reverse']) dns.promises[name] = deny;
for (const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) child[name] = deny;
globalThis.fetch = deny;
globalThis.WebSocket = class { constructor() { deny(); } };
syncBuiltinESMExports();
for (const key of Object.keys(process.env)) if (/^(?:SUPABASE_|SMTP_|BCCR_|DATABASE_URL$|PGPASSWORD$|PDF_RENDERER_|CHROME_PATH$|NODE_OPTIONS$)/i.test(key)) deny();
`;

async function filesBelow(directory, prefix = '') {
  const names = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    assert.equal(entry.isSymbolicLink(), false, 'No links in emitted output');
    if (entry.isDirectory()) names.push(...await filesBelow(join(directory, entry.name), name + '/'));
    else names.push(name);
  }
  return names.sort();
}

async function withDockerContext(run) {
  const base = await realpath(tmpdir());
  const directory = await realpath(await mkdtemp(join(base, 'gentia-pdf-build-')));
  assert.equal(dirname(directory), base);
  const modulesLink = join(directory, 'node_modules');
  let linked = false;
  try {
    for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'src']) {
      await cp(join(repository, name), join(directory, name), { recursive: true, dereference: false, errorOnExist: true });
    }
    await mkdir(join(directory, 'services/pdf-renderer'), { recursive: true });
    for (const name of ['tsconfig.json', 'server.mjs']) {
      await cp(join(repository, 'services/pdf-renderer', name), join(directory, 'services/pdf-renderer', name));
    }
    for (const name of ['public', 'scripts', '.env']) {
      await assert.rejects(lstat(join(directory, name)), { code: 'ENOENT' });
    }
    await symlink(dependencyDirectory, modulesLink, process.platform === 'win32' ? 'junction' : 'dir');
    linked = true;
    assert.equal(await realpath(modulesLink), dependencyDirectory);
    await writeFile(join(directory, 'build-tripwire.mjs'), tripwire);
    await run(directory);
  } finally {
    // Unlink the verified junction before any recursive removal. Only a fresh
    // direct child of the canonical temp root is eligible for cleanup.
    assert.equal(dirname(directory), base);
    assert.ok(relative(base, directory).startsWith('gentia-pdf-build-'));
    assert.equal(relative(base, directory).includes(sep), false);
    assert.equal(await realpath(directory), directory);
    if (linked) {
      assert.equal((await lstat(modulesLink)).isSymbolicLink(), true);
      assert.equal(await realpath(modulesLink), dependencyDirectory);
      await unlink(modulesLink);
      await assert.rejects(lstat(modulesLink), { code: 'ENOENT' });
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

function nodeIn(directory, args) {
  const result = spawnSync(process.execPath, ['--import', './build-tripwire.mjs', ...args], {
    cwd: directory, env: childEnvironment(), encoding: 'utf8', windowsHide: true,
    timeout: 60_000, maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(result.error, undefined, 'Node child must complete without spawn error or timeout');
  assert.equal(result.signal, null);
  assert.doesNotMatch(result.stdout + result.stderr, /PDF_BUILD_FORBIDDEN_IO/);
  return result;
}
const compile = (directory, project) => nodeIn(directory, ['node_modules/typescript/bin/tsc', '--project', project]);

test('worker Docker build uses its scoped project and preserves isolation and runtime paths', async () => {
  const docker = await readFile(join(repository, 'services/pdf-renderer/Dockerfile'), 'utf8');
  const ignore = await readFile(join(repository, 'services/pdf-renderer/Dockerfile.dockerignore'), 'utf8');
  const config = JSON.parse(await readFile(join(repository, projectPath), 'utf8'));
  assert.match(docker, /^COPY services\/pdf-renderer\/tsconfig\.json \.\/services\/pdf-renderer\/tsconfig\.json$/m);
  assert.match(docker, /^RUN node node_modules\/typescript\/bin\/tsc --project services\/pdf-renderer\/tsconfig\.json$/m);
  assert.doesNotMatch(docker, /^RUN .*--project tsconfig\.json$/m);
  assert.match(docker, /^COPY --from=build \/build\/dist\/core\/security\/pdf-renderer\.js \.\/dist\/core\/security\/pdf-renderer\.js$/m);
  assert.match(docker, /^USER node$/m);
  assert.match(docker, /^CMD \["node", "services\/pdf-renderer\/server\.mjs"\]$/m);
  assert.doesNotMatch(docker, /--no-sandbox|--disable-setuid-sandbox|COPY public/);
  assert.match(ignore, /^!services\/pdf-renderer\/\*\*$/m);
  assert.equal(resolve(repository, 'services/pdf-renderer', config.extends), join(repository, 'tsconfig.json'));
  assert.deepEqual(config.include.map(name => relative(repository, resolve(repository, 'services/pdf-renderer', name)).split(sep).join('/')), [rendererPath]);
  assert.equal(config.compilerOptions.noEmitOnError, true);
});

test('old full ERP compiler reproduces the missing public modules in the worker build context', async () => {
  await withDockerContext(async directory => {
    const result = compile(directory, 'tsconfig.json');
    assert.equal(result.status, 2);
    for (const name of ['customer-email-recipients.js', 'account-statement-pdf-snapshot.js', 'statement-cutoff.js']) {
      assert.ok(result.stdout.includes('TS2307') && result.stdout.includes(name), 'Expected missing public module: ' + name);
    }
  });
});

test('scoped compiler ignores unrelated ERP errors and emits an importable, functional renderer only', async () => {
  await withDockerContext(async directory => {
    await writeFile(join(directory, 'src/worker-build-unrelated-erp.ts'), 'export const unrelatedERP: number = "synthetic type error";\n');
    const result = compile(directory, projectPath);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(await filesBelow(join(directory, 'dist')), ['core/security/pdf-renderer.js']);
    assert.equal(nodeIn(directory, ['--check', outputPath]).status, 0);
    const probe = `
import assert from 'node:assert/strict';
import { preparePdfHtml, PdfRenderGate } from './${outputPath}';
import { createPdfWorker } from './services/pdf-renderer/server.mjs';
const clean = preparePdfHtml('<!doctype html><html><body><script>throw 1</script><p>synthetic worker</p><img src="https://example.invalid/private.png"></body></html>');
assert.ok(clean.includes('synthetic worker'));
assert.ok(!clean.includes('<script'));
assert.ok(!clean.includes('https://example.invalid/private.png'));
const gate = new PdfRenderGate(1, 1, 1000);
const first = await gate.acquire();
let acquired = false;
const next = gate.acquire().then(release => { acquired = true; release(); });
await Promise.resolve(); assert.equal(acquired, false); first(); await next; assert.equal(acquired, true);
const worker = createPdfWorker({ token: 'synthetic-worker-token-0123456789abcdef', render: async () => Buffer.from('%PDF-1.4 synthetic') });
await worker.ready; assert.equal(worker.getState(), 'ready');
worker.server.close();
console.log('PDF_WORKER_SCOPED_BUILD_OK');
`;
    await writeFile(join(directory, 'runtime-probe.mjs'), probe);
    const runtime = nodeIn(directory, ['runtime-probe.mjs']);
    assert.equal(runtime.status, 0, runtime.stdout + runtime.stderr);
    assert.match(runtime.stdout, /PDF_WORKER_SCOPED_BUILD_OK/);
  });
});

test('renderer type errors fail closed without emitting a worker artifact', async () => {
  await withDockerContext(async directory => {
    const source = await readFile(join(directory, rendererPath), 'utf8');
    await writeFile(join(directory, rendererPath), source + '\nconst syntheticWorkerBuildTypeError: number = "must reject";\n');
    const result = compile(directory, projectPath);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /TS2322/);
    await assert.rejects(lstat(join(directory, outputPath)), { code: 'ENOENT' });
    await assert.rejects(lstat(join(directory, 'dist')), { code: 'ENOENT' });
  });
});

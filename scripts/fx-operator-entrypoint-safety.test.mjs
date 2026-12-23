import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, lstat, readdir, writeFile, unlink, rmdir, readFile } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = ['test-exchange-rate-failure-alert.mjs', 'test-peru-exchange-rate-update.mjs'];
const files = scripts.map(name => fileURLToPath(new URL('./' + name, import.meta.url)));
const fixture = new URL('./fixtures/isolated-fx-operator-runtime.mjs', import.meta.url).href;
const preloader = new URL('./fixtures/operator-no-live-io.mjs', import.meta.url).href;
const workspace = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const base = join(workspace, '.local-tools');
const canary = 'P176_FX_ENTRY_PRIVATE_CANARY', hostname = 'p176-poison-fx.invalid';
const environment = () => {
  const allowed = {};
  for (const key of Object.keys(process.env)) if (/^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(key)) allowed[key] = process.env[key];
  return { ...allowed, NODE_ENV: 'test', DISABLE_BACKGROUND_JOBS: 'false', EMAIL_NOTIFICATIONS_ENABLED: 'true',
    SUPABASE_URL: 'https://' + hostname, SUPABASE_DB_HOST: hostname, SUPABASE_DB_PASSWORD: canary,
    SUPABASE_SERVICE_ROLE_KEY: canary, PGPASSWORD: canary, SMTP_PASSWORD: canary, ERP_TEST_PASSWORD: canary };
};
let directory;
before(async () => {
  assert.equal(await realpath(base), base); assert.equal((await lstat(base)).isSymbolicLink(), false);
  directory = await realpath(await mkdtemp(join(base, 'p176-fx-entry-')));
  assert.equal(dirname(directory), base); assert.ok(basename(directory).startsWith('p176-fx-entry-'));
  await writeFile(join(directory, '.env'), 'SUPABASE_DB_PASSWORD=' + canary + '\nSMTP_PASSWORD=' + canary + '\n');
});
after(async () => {
  if (!directory) return;
  assert.equal(await realpath(base), base); assert.equal(await realpath(directory), directory);
  assert.equal(dirname(directory), base); assert.equal((await lstat(directory)).isSymbolicLink(), false);
  assert.deepEqual(await readdir(directory), ['.env']); assert.equal((await lstat(join(directory, '.env'))).isSymbolicLink(), false);
  await unlink(join(directory, '.env')); await rmdir(directory);
});
function execute(args, { preload = false } = {}) {
  const result = spawnSync(process.execPath, [...(preload ? ['--import', preloader] : []), ...args], {
    cwd: directory, env: environment(), encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 256 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(result.error, undefined); assert.equal(result.signal, null);
  for (const text of [canary, hostname]) assert.equal((result.stdout + result.stderr).includes(text), false);
  return result;
}
const runtimeDirectories = async () => new Set((await readdir(base)).filter(name => name.startsWith('p176-fx-operator-')));
for (const [label, args] of [['help', ['--help']], ['apply', ['--apply']], ['live', ['--live']],
  ['target', ['--url=https://' + hostname]], ['password', ['--password=' + canary]], ['connection string', ['postgresql://' + hostname + '/' + canary]]]) {
  for (const [index, file] of files.entries()) test(scripts[index] + ' rejects ' + label + ' before reading credentials or creating a fixture', async () => {
    const before = await runtimeDirectories(), result = execute([file, ...args], { preload: true });
    assert.equal(result.status, 1); assert.equal(result.stdout, ''); assert.match(result.stderr, /INVALID_ARGUMENTS/);
    assert.doesNotMatch(result.stderr, /OPERATOR_GUARD_FORBIDDEN|P176_FX_BLOCKED/);
    assert.deepEqual(await runtimeDirectories(), before);
  });
}
for (const [index, file] of files.entries()) test(scripts[index] + ' safely ignores poisoned parent configuration and a foreign synthetic .env', async () => {
  const before = await runtimeDirectories(), result = execute(['--test-reporter=tap', file], { preload: true });
  assert.equal(result.status, 0, result.stderr); assert.doesNotMatch(result.stderr, /OPERATOR_GUARD_FORBIDDEN|P176_FX_BLOCKED/);
  const expected = index === 0 ? 9 : 13;
  assert.match(result.stdout, new RegExp('# tests ' + expected + '\\s')); assert.match(result.stdout, new RegExp('# pass ' + expected + '\\s'));
  assert.match(result.stdout, /# fail 0\s/); assert.equal(await readFile(join(directory, '.env'), 'utf8'), 'SUPABASE_DB_PASSWORD=' + canary + '\nSMTP_PASSWORD=' + canary + '\n');
  assert.deepEqual(await runtimeDirectories(), before);
});
const probes = [
  ['environment-file', "process.loadEnvFile('.env')"],
  ['environment-file-read', "(await import('node:fs')).readFileSync('.env')"],
  ['network', "(await import('node:net')).connect(9,'127.0.0.1')"],
  ['dns', "await (await import('node:dns/promises')).resolve4('synthetic.invalid')"],
  ['fetch', "await fetch('https://unexpected-fx.invalid')"],
  ['database-import', "await import('pg')"],
  ['child-process', "(await import('node:child_process')).spawn(process.execPath,['-e','process.exit(0)'])"],
  ['browser-import', "await import('@playwright/test')"],
  ['worker-import', "await import('node:worker_threads')"],
  ['mail-import', "await import('nodemailer')"],
];
for (const [name, operation] of probes) test('FX runtime records even a caught forbidden ' + name + ' attempt', async () => {
  const before = await runtimeDirectories();
  const code = `import {isolatedFxOperatorRuntime} from ${JSON.stringify(fixture)}; const runtime=await isolatedFxOperatorRuntime(); try { ${operation}; } catch {} let blocked=false; try { await runtime.close(); } catch { blocked=true; } if(!blocked) throw Error('Forbidden attempt was lost'); console.log('P176_FX_GUARD_CAUGHT');`;
  const result = execute(['--input-type=module', '-e', code]);
  assert.equal(result.status, 86); assert.match(result.stdout, /P176_FX_GUARD_CAUGHT/); assert.match(result.stderr, /P176_FX_BLOCKED:/);
  assert.deepEqual(await runtimeDirectories(), before);
});

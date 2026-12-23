import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertIsolatedTestArgs } from './lib/migration-preview.mjs';

assertIsolatedTestArgs();
const preloader = new URL('./fixtures/operator-no-live-io.mjs', import.meta.url).href;
const cwd = fileURLToPath(new URL('./fixtures/', import.meta.url));
const canary = 'SYNTHETIC-P176-RETIRED-NO-IO';
const hostname = 'retired-p176.example.invalid';
const retired = [
  'test-all-account-subsidiary-links.mjs',
  'test-bank-fee-actions.mjs',
  'test-bank-deposit-management.mjs',
];
const osEnvironment = () => {
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR']) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key];
  }
  return env;
};
const canaryEnvironment = () => ({
  ...osEnvironment(), NODE_ENV: 'test', DISABLE_BACKGROUND_JOBS: 'true',
  EMAIL_NOTIFICATIONS_ENABLED: 'true', SUPABASE_URL: 'https://' + hostname,
  SUPABASE_DB_HOST: hostname, SUPABASE_DB_USER: 'postgres.synthetic-p176',
  SUPABASE_DB_PORT: '5432', SUPABASE_DB_PASSWORD: canary,
  SUPABASE_SERVICE_ROLE_KEY: canary, PGPASSWORD: canary,
  DATABASE_URL: 'postgresql://synthetic:' + canary + '@' + hostname + '/synthetic',
  ERP_TEST_PASSWORD: canary, SMTP_PASSWORD: canary,
});

function child(args, env) {
  const result = spawnSync(process.execPath, args, {
    cwd, env, shell: false, encoding: 'utf8', timeout: 10_000,
    killSignal: 'SIGKILL', maxBuffer: 128 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  assert.equal(result.error, undefined, 'Guarded child must not time out or fail to spawn');
  assert.equal(result.signal, null, 'Guarded child must confirm exit');
  for (const output of [result.stdout, result.stderr]) {
    assert.equal(output.includes(canary), false, 'Never reflect argument or credential canaries');
    assert.equal(output.includes(hostname), false, 'Never reflect destinations');
    assert.doesNotMatch(output, /OPERATOR_GUARD_FORBIDDEN:/, 'No credential, environment or live IO attempt is allowed');
  }
  return result;
}

const variants = [
  [], ['--help'], ['-h'], ['--dry-run'], ['--verify'], ['--snapshot'], ['--live'],
  ['--apply'], ['--apply=true'], ['--help', '--apply'], ['--dry-run', '--apply'],
  ['--project-ref=' + canary], ['--host=' + hostname], ['--password=' + canary],
  ['--token=' + canary], ['--url=https://' + hostname], ['--file=' + canary],
  ['../' + canary + '.sql'], ['--dry-run', '--dry-run'], ['--unknown=' + canary],
];

for (const file of retired) test('retired live test ' + file + ' blocks every mode before credentials or IO', () => {
  for (const args of variants) {
    const script = fileURLToPath(new URL('./' + file, import.meta.url));
    const result = child(['--import', preloader, script, ...args], canaryEnvironment());
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    const report = JSON.parse(result.stderr);
    assert.equal(report.mode, 'blocked');
    assert.equal(report.code, 'OPERATOR_RETIRED');
    assert.equal(report.entrypoint, 'scripts/' + file);
    assert.equal(typeof report.message, 'string');
    assert.ok(report.message.length > 20);
    for (const key of ['appliesSql', 'loadsEnvironment', 'opensConnections', 'executionSupported']) assert.equal(report[key], false);
    for (const key of ['files', 'applied', 'verified', 'checks', 'rows', 'deleted', 'updated', 'credentials']) assert.equal(Object.hasOwn(report, key), false);
  }
});

test('Node test discovery reaches only the retirement contract and cannot execute the legacy checks', () => {
  // Node's parent test runner copies its environment when forking. Keep that
  // environment free of credentials; the inherited tripwire still guards each
  // discovered child and refuses any live DB/environment import or network IO.
  const scripts = retired.map(file => fileURLToPath(new URL('./' + file, import.meta.url)));
  const result = child(['--import', preloader, '--test', '--test-concurrency=1', '--test-reporter=tap', ...scripts], {
    ...osEnvironment(), NODE_ENV: 'test', DISABLE_BACKGROUND_JOBS: 'true', EMAIL_NOTIFICATIONS_ENABLED: 'false',
  });
  assert.equal(result.status, 1, 'Node discovery must report retired entries as blocked, not silently pass');
  assert.equal((result.stdout.match(/"code":"OPERATOR_RETIRED"/g) ?? []).length, retired.length);
  for (const file of retired) assert.ok(result.stdout.includes('scripts/' + file));
  assert.match(result.stdout, /# tests 3\b/);
  assert.match(result.stdout, /# fail 3\b/);
  assert.match(result.stdout, /# skipped 0\b/);
});

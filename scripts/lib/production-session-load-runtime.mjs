import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {assertPreparedProductionLoadConfiguration} from './production-load-options.mjs';

// This module has no startup side effects. Only the explicit CLI invokes it after target validation.
export async function runProductionSessionLoad(configuration) {
assertPreparedProductionLoadConfiguration(configuration);
const {baseUrl,sessionCount,durationSeconds,loginRate,loginIntervalMs,thinkTimeMs,timeoutMs,
  outputFile,explicitTechnicalEmail,supabaseUrl,anonKey,serviceRoleKey,turnstileToken,databaseOptions}=configuration;
const parsedBaseUrl=new URL(baseUrl);
const {default:pg}=await import('pg');
const database=new pg.Client(databaseOptions);
const runId = `${Date.now()}-${randomBytes(4).toString('hex')}`;
const runStartedAt = new Date().toISOString();
const password = `Gentia!${randomBytes(18).toString('base64url')}9a`;
const sessions = [];
const observations = [];
let technicalUser;
let snapshot;
let authUserId;
let databaseConnected = false;
let databaseMutationAttempted = false;
let cleanupResult = { attempted: false, authIdentityDeleted: false, databaseRestored: false, verified: false };

const sleep = milliseconds => new Promise(resolvePromise => setTimeout(resolvePromise, milliseconds));
const sanitizedMessage = value => String(value || 'Error desconocido')
  .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTADO]')
  .replace(/eyJ[A-Za-z0-9._-]{20,}/g, '[JWT REDACTADO]')
  .slice(0, 500);

async function jsonFetch(url, init = {}, requestTimeoutMs = timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { response, data };
  } finally { clearTimeout(timeout); }
}

async function adminAuth(path, init = {}) {
  const { response, data } = await jsonFetch(new URL(path, supabaseUrl), {
    ...init,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!response.ok) {
    const message = data && typeof data === 'object' ? data.message || data.msg || data.error : data;
    throw new Error(`Supabase Auth respondió ${response.status}: ${sanitizedMessage(message)}`);
  }
  return data;
}

async function observedRequest({ phase, label, path, method = 'GET', session, body, fatal = false }) {
  const started = performance.now();
  const record = { phase, label, status: 0, startedAtMs: started, endedAtMs: started, durationMs: 0, ok: false, timeout: false };
  try {
    const headers = { Accept: 'application/json' };
    if (path === '/api/auth/login' || path === '/api/auth/logout') headers.Origin = new URL(baseUrl).origin;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (session) {
      headers.Authorization = `Bearer ${session.accessToken}`;
      headers['X-Device-Token'] = session.deviceToken;
    }
    const { response, data } = await jsonFetch(new URL(path, `${baseUrl}/`), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    record.status = response.status;
    record.ok = response.ok;
    if (!response.ok) {
      const message = data && typeof data === 'object' ? data.error?.message || data.message : data;
      throw new Error(`${label} respondió HTTP ${response.status}: ${sanitizedMessage(message)}`);
    }
    return data;
  } catch (cause) {
    record.timeout = cause instanceof Error && cause.name === 'AbortError';
    if (fatal) throw cause;
    return null;
  } finally {
    record.endedAtMs = performance.now();
    record.durationMs = Number((record.endedAtMs - started).toFixed(3));
    observations.push(record);
  }
}

const identifierSnapshot = async (table, idColumn, userId) => (await database.query(
  `select ${idColumn}::text id from public.${table} where user_id=$1 order by ${idColumn}`,
  [userId],
)).rows.map(row => row.id);

async function prepareTechnicalUser() {
  const userQuery = explicitTechnicalEmail
    ? await database.query(`select user_id,email,password_hash,auth_user_id::text,first_name,last_name,timezone_id,is_active from public.users where lower(email)=$1 limit 1`, [explicitTechnicalEmail])
    : await database.query(`select user_id,email,password_hash,auth_user_id::text,first_name,last_name,timezone_id,is_active
        from public.users
        where lower(email) like 'gentia-load-%@example.invalid'
          and is_active=false and auth_user_id is null
        order by user_id desc limit 1`);
  if (!userQuery.rows.length) {
    throw new Error('No existe una identidad técnica inactiva gentia-load-*@example.invalid. Defina LOAD_TEST_EMAIL con un registro técnico ya creado.');
  }
  technicalUser = userQuery.rows[0];
  const userId = Number(technicalUser.user_id);
  if (!technicalUser.email.endsWith('@example.invalid') || technicalUser.is_active || technicalUser.auth_user_id) {
    throw new Error('La identidad técnica debe estar inactiva, sin vínculo Auth y bajo @example.invalid.');
  }
  const candidateSnapshot = {
    user: { ...technicalUser },
    roles: await identifierSnapshot('user_roles', 'role_id', userId),
    subsidiaries: await identifierSnapshot('user_subsidiaries', 'subsidiary_id', userId),
    sessions: await identifierSnapshot('sessions', 'session_id', userId),
    devices: await identifierSnapshot('devices', 'device_id', userId),
    loginHistory: await identifierSnapshot('login_history', 'history_id', userId),
    passwordHistory: await identifierSnapshot('password_history', 'history_id', userId),
    companySessions: await identifierSnapshot('user_company_sessions', 'session_id', userId),
    roleSessions: await identifierSnapshot('user_role_sessions', 'session_id', userId),
  };
  if (candidateSnapshot.roles.length || candidateSnapshot.subsidiaries.length || candidateSnapshot.sessions.length || candidateSnapshot.devices.length || candidateSnapshot.companySessions.length || candidateSnapshot.roleSessions.length) {
    throw new Error('La identidad técnica conserva acceso o sesiones. No se modificará hasta que un administrador la deje completamente inactiva.');
  }
  snapshot = candidateSnapshot;

  const role = (await database.query(`select role_id from public.roles where lower(role_name) in ('administrador','administrator','admin') order by is_system_role desc,role_id limit 1`)).rows[0];
  const subsidiary = (await database.query(`select subsidiary_id from public.subsidiaries where is_active=true order by subsidiary_id limit 1`)).rows[0];
  if (!role || !subsidiary) throw new Error('No existe un rol administrador o una subsidiaria activa para la prueba.');

  const identity = await adminAuth('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email: technicalUser.email,
      password,
      email_confirm: true,
      user_metadata: { technical_load_test: true, run_id: runId },
    }),
  });
  const createdAuthId = String(identity?.id || identity?.user?.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(createdAuthId)) throw new Error('Supabase Auth no devolvió una identidad técnica válida.');
  authUserId = createdAuthId;

  await database.query('begin');
  try {
    const claimed = await database.query(`update public.users u set auth_user_id=$2::uuid,password_hash='auth:'||$2,is_active=true
      where u.user_id=$1 and u.is_active=false and u.auth_user_id is null
        and u.email=$3 and u.password_hash is not distinct from $4
        and u.first_name is not distinct from $5 and u.last_name is not distinct from $6
        and u.timezone_id is not distinct from $7
        and not exists(select 1 from public.user_roles r where r.user_id=u.user_id)
        and not exists(select 1 from public.user_subsidiaries s where s.user_id=u.user_id)
        and not exists(select 1 from public.sessions s where s.user_id=u.user_id)
        and not exists(select 1 from public.devices d where d.user_id=u.user_id)
        and not exists(select 1 from public.user_company_sessions c where c.user_id=u.user_id)
        and not exists(select 1 from public.user_role_sessions r where r.user_id=u.user_id)
      returning u.user_id`, [userId, authUserId, snapshot.user.email, snapshot.user.password_hash,
        snapshot.user.first_name, snapshot.user.last_name, snapshot.user.timezone_id]);
    if (claimed.rowCount !== 1) throw new Error('La identidad técnica cambió durante la preparación. No se adquirió su control.');
    // Only a successful claim can enable database cleanup. A read-only rejection
    // must never delete pre-existing sessions, devices, histories or assignments.
    databaseMutationAttempted = true;
    await database.query(`insert into public.user_roles(user_id,role_id) values($1,$2) on conflict do nothing`, [userId, role.role_id]);
    await database.query(`insert into public.user_subsidiaries(user_id,subsidiary_id) values($1,$2) on conflict do nothing`, [userId, subsidiary.subsidiary_id]);
    await database.query('commit');
  } catch (cause) {
    await database.query('rollback');
    throw cause;
  }
  return { userId, roleId: Number(role.role_id), subsidiaryId: Number(subsidiary.subsidiary_id) };
}

async function createApplicationSession(index, context) {
  const deviceToken = `gentia-load-${runId}-${index}-${randomBytes(12).toString('hex')}`;
  let login;
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    try {
      login = await observedRequest({
        phase: 'session-bootstrap',
        label: 'POST /api/auth/login',
        path: '/api/auth/login',
        method: 'POST',
        body: {
          email: technicalUser.email,
          password,
          deviceToken,
          deviceName: `Carga certificación ${index + 1}`,
          ...(turnstileToken ? { turnstileToken } : {}),
        },
        fatal: true,
      });
      break;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (!/rate limit|too many requests/i.test(message) || attempt === 8) throw cause;
      await sleep(Math.min(30_000, 5_000 * attempt));
    }
  }
  const accessToken = String(login?.accessToken || '');
  if (!accessToken) throw new Error('El inicio de sesión no devolvió token de acceso.');
  const session = { index, deviceToken, accessToken };
  const bootstrap = await observedRequest({
    phase: 'session-bootstrap',
    label: 'POST /api/auth/bootstrap',
    path: '/api/auth/bootstrap',
    method: 'POST',
    session,
    body: { preferredRoleId: context.roleId, preferredSubsidiaryId: context.subsidiaryId },
    fatal: true,
  });
  if (Number(bootstrap?.bootstrapVersion) !== 1) throw new Error('El servidor no devolvió bootstrapVersion 1.');
  sessions.push(session);
  if (sessions.length % 10 === 0 || sessions.length === sessionCount) {
    console.error(`[carga] Sesiones preparadas: ${sessions.length}/${sessionCount}`);
  }
  return session;
}

async function createSessionBatch(from, to, context) {
  for (let cursor = from; cursor < to; cursor += loginRate) {
    const batchStartedAt = Date.now();
    await Promise.all(Array.from({ length: Math.min(loginRate, to - cursor) }, (_, offset) => createApplicationSession(cursor + offset, context)));
    if (cursor + loginRate < to) await sleep(Math.max(0, loginIntervalMs - (Date.now() - batchStartedAt)));
  }
}

const workloadEndpoints = [
  // Mezcla ponderada de navegación real posterior al bootstrap (15 posiciones).
  // Las repeticiones expresan frecuencia de uso sin encadenar la misma vista.
  { label: 'GET /api/sales/invoices', path: '/api/sales/invoices' },
  { label: 'GET /api/purchasing/supplier-invoices', path: '/api/purchasing/supplier-invoices' },
  { label: 'GET /api/entities/customers', path: '/api/entities/customers' },
  { label: 'GET /api/organization/departments', path: '/api/organization/departments' },
  { label: 'GET /api/banking/bank-accounts', path: '/api/banking/bank-accounts' },
  { label: 'GET /api/fixed-assets/assets', path: '/api/fixed-assets/assets' },
  { label: 'GET /api/sales/invoices', path: '/api/sales/invoices' },
  { label: 'GET /api/purchasing/supplier-invoices', path: '/api/purchasing/supplier-invoices' },
  { label: 'GET /api/organization/cost-centers', path: '/api/organization/cost-centers' },
  { label: 'GET /api/entities/customers', path: '/api/entities/customers' },
  { label: 'GET /api/banking/bank-statements', path: '/api/banking/bank-statements' },
  { label: 'GET /api/fixed-assets/asset-categories', path: '/api/fixed-assets/asset-categories' },
  { label: 'GET /api/sales/invoices', path: '/api/sales/invoices' },
  { label: 'GET /api/purchasing/supplier-invoices', path: '/api/purchasing/supplier-invoices' },
  { label: 'GET /api/reports/accounting/options', path: '/api/reports/accounting/options' },
];

const endpointFor = (session, iteration = 0) => workloadEndpoints[(session.index + iteration) % workloadEndpoints.length];
const readOnce = (phase, session, iteration = 0) => {
  const endpoint = endpointFor(session, iteration);
  return observedRequest({ phase, label: endpoint.label, path: endpoint.path, session });
};

async function resetServerMetrics(session) {
  await observedRequest({ phase: 'telemetry', label: 'POST /api/internal/performance', path: '/api/internal/performance', method: 'POST', session, fatal: true });
}

async function readServerMetrics(session) {
  return observedRequest({ phase: 'telemetry', label: 'GET /api/internal/performance', path: '/api/internal/performance', session, fatal: true });
}

async function runRamp() {
  for (const count of [10, 30, 60, 100, sessionCount].filter((value, index, all) => value <= sessionCount && all.indexOf(value) === index)) {
    await Promise.all(sessions.slice(0, count).map((session, index) => readOnce(`ramp-${count}`, session, index)));
    await sleep(2000);
  }
}

async function runSustained() {
  const deadline = Date.now() + durationSeconds * 1000;
  console.error(`[carga] Fase sostenida iniciada: ${sessionCount} sesiones durante ${durationSeconds} segundos.`);
  const progress = setInterval(() => {
    console.error(`[carga] Fase sostenida: ${Math.max(0, Math.ceil((deadline - Date.now()) / 1000))} segundos restantes.`);
  }, 60_000);
  progress.unref();
  try {
    await Promise.all(sessions.map(async session => {
      let iteration = 0;
      while (Date.now() < deadline) {
        await readOnce('sustained-120', session, iteration++);
        const jitter = Math.floor(Math.random() * Math.max(250, Math.floor(thinkTimeMs / 3)));
        await sleep(thinkTimeMs + jitter);
      }
    }));
  } finally { clearInterval(progress); }
}

const percentile = (values, fraction) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
};

function summarize(records) {
  const durations = records.map(record => record.durationMs);
  const bounds = records.reduce((value, record) => ({
    startedAtMs: Math.min(value.startedAtMs, record.startedAtMs),
    endedAtMs: Math.max(value.endedAtMs, record.endedAtMs),
  }), { startedAtMs: Number.POSITIVE_INFINITY, endedAtMs: 0 });
  const elapsed = records.length ? Math.max(1, bounds.endedAtMs - bounds.startedAtMs) : 1;
  return {
    requests: records.length,
    success: records.filter(record => record.ok).length,
    errors: records.filter(record => !record.ok).length,
    timeouts: records.filter(record => record.timeout).length,
    successRate: Number((records.filter(record => record.ok).length * 100 / Math.max(1, records.length)).toFixed(3)),
    p50Ms: Number(percentile(durations, 0.5).toFixed(3)),
    p95Ms: Number(percentile(durations, 0.95).toFixed(3)),
    p99Ms: Number(percentile(durations, 0.99).toFixed(3)),
    maxMs: Number(Math.max(0, ...durations).toFixed(3)),
    aggregateRps: Number((records.length * 1000 / elapsed).toFixed(3)),
  };
}

function groupedSummary(records, field) {
  return Object.fromEntries([...new Set(records.map(record => record[field]))].sort().map(key => [key, summarize(records.filter(record => record[field] === key))]));
}

async function restoreTechnicalUser() {
  cleanupResult.attempted = true;
  const failures = [];
  if (authUserId) {
    try {
      await adminAuth(`/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, { method: 'DELETE' });
      cleanupResult.authIdentityDeleted = true;
    } catch (cause) { failures.push(`Auth: ${sanitizedMessage(cause instanceof Error ? cause.message : cause)}`); }
  }
  if (databaseConnected && databaseMutationAttempted && snapshot && technicalUser) {
    const userId = Number(technicalUser.user_id);
    try {
      await database.query('begin');
      const current = (await database.query(`select auth_user_id::text as auth_user_id,password_hash,email,is_active
        from public.users where user_id=$1 for update`, [userId])).rows[0];
      if (!current || current.auth_user_id !== authUserId || current.password_hash !== 'auth:' + authUserId
          || current.email !== snapshot.user.email || current.is_active !== true) {
        throw new Error('La identidad técnica ya no pertenece a esta ejecución. Se requiere revisar su recuperación; no se eliminaron sus datos.');
      }
      for (const table of ['user_company_sessions', 'user_role_sessions', 'sessions', 'devices']) {
        await database.query(`delete from public.${table} where user_id=$1`, [userId]);
      }
      await database.query(`delete from public.login_history where user_id=$1 and not (history_id::text=any($2::text[]))`, [userId, snapshot.loginHistory]);
      await database.query(`delete from public.password_history where user_id=$1 and not (history_id::text=any($2::text[]))`, [userId, snapshot.passwordHistory]);
      await database.query('delete from public.user_roles where user_id=$1', [userId]);
      await database.query('delete from public.user_subsidiaries where user_id=$1', [userId]);
      for (const roleId of snapshot.roles) await database.query('insert into public.user_roles(user_id,role_id) values($1,$2)', [userId, roleId]);
      for (const subsidiaryId of snapshot.subsidiaries) await database.query('insert into public.user_subsidiaries(user_id,subsidiary_id) values($1,$2)', [userId, subsidiaryId]);
      await database.query(`update public.users set email=$2,password_hash=$3,auth_user_id=$4::uuid,first_name=$5,last_name=$6,timezone_id=$7,is_active=$8 where user_id=$1`, [
        userId,
        snapshot.user.email,
        snapshot.user.password_hash,
        snapshot.user.auth_user_id,
        snapshot.user.first_name,
        snapshot.user.last_name,
        snapshot.user.timezone_id,
        snapshot.user.is_active,
      ]);
      // Los historiales anteriores se preservan como evidencia; solo se retiran
      // los eventos y hashes generados durante esta ejecución controlada.
      await database.query('commit');
      cleanupResult.databaseRestored = true;
      const verification = (await database.query(`select
        (select count(*)::int from public.sessions where user_id=$1) sessions,
        (select count(*)::int from public.devices where user_id=$1) devices,
        (select count(*)::int from public.user_company_sessions where user_id=$1) company_sessions,
        (select count(*)::int from public.user_role_sessions where user_id=$1) role_sessions,
        (select count(*)::int from public.user_roles where user_id=$1) roles,
        (select count(*)::int from public.user_subsidiaries where user_id=$1) subsidiaries,
        (select count(*)::int from public.login_history where user_id=$1) login_history,
        (select count(*)::int from public.password_history where user_id=$1) password_history,
        (select email from public.users where user_id=$1) email,
        (select password_hash from public.users where user_id=$1) password_hash,
        (select first_name from public.users where user_id=$1) first_name,
        (select last_name from public.users where user_id=$1) last_name,
        (select timezone_id::text from public.users where user_id=$1) timezone_id,
        (select is_active from public.users where user_id=$1) is_active,
        (select auth_user_id is null from public.users where user_id=$1) auth_detached`, [userId])).rows[0];
      cleanupResult.verified = verification.sessions === 0
        && verification.devices === 0
        && verification.company_sessions === 0
        && verification.role_sessions === 0
        && verification.roles === snapshot.roles.length
        && verification.subsidiaries === snapshot.subsidiaries.length
        && verification.login_history === snapshot.loginHistory.length
        && verification.password_history === snapshot.passwordHistory.length
        && verification.email === snapshot.user.email
        && verification.password_hash === snapshot.user.password_hash
        && verification.first_name === snapshot.user.first_name
        && verification.last_name === snapshot.user.last_name
        && verification.timezone_id === (snapshot.user.timezone_id === null ? null : String(snapshot.user.timezone_id))
        && verification.is_active === snapshot.user.is_active
        && verification.auth_detached === (snapshot.user.auth_user_id === null);
      if (!cleanupResult.verified) failures.push('La verificación posterior no coincide con el estado operativo inicial.');
    } catch (cause) {
      await database.query('rollback').catch(() => undefined);
      failures.push(`Base de datos: ${sanitizedMessage(cause instanceof Error ? cause.message : cause)}`);
    }
  }
  if (failures.length) throw new Error(`Limpieza incompleta. ${failures.join(' ')}`);
}

let primaryFailure;
let cleanupFailure;
let report;
try {
  await database.connect();
  databaseConnected = true;
  const health = await jsonFetch(new URL('/api/health', `${baseUrl}/`));
  if (!health.response.ok || health.data?.status !== 'ok') throw new Error('La verificación /api/health no fue satisfactoria.');
  const context = await prepareTechnicalUser();

  const firstSession = await createApplicationSession(0, context);
  await resetServerMetrics(firstSession);
  await createSessionBatch(1, sessionCount, context);
  const bootstrapServerMetrics = await readServerMetrics(firstSession);
  await resetServerMetrics(firstSession);

  const clientWorkloadStarted = performance.now();
  await runRamp();
  await runSustained();
  await sleep(10_000);
  for (let index = 0; index < 6; index += 1) await readOnce('recovery', firstSession, index);
  const workloadElapsedSeconds = (performance.now() - clientWorkloadStarted) / 1000;
  const workloadServerMetrics = await readServerMetrics(firstSession);

  const bootstrapRecords = observations.filter(record => record.phase === 'session-bootstrap');
  const workloadRecords = observations.filter(record => record.phase.startsWith('ramp-') || record.phase === 'sustained-120' || record.phase === 'recovery');
  const sustained = summarize(observations.filter(record => record.phase === 'sustained-120'));
  sustained.rps = Number((sustained.requests / durationSeconds).toFixed(3));
  const criteria = {
    successRateAtLeast99: sustained.successRate >= 99,
    errorRateBelow1: sustained.requests > 0 && sustained.errors / sustained.requests < 0.01,
    zeroTimeouts: sustained.timeouts === 0,
    p95Below1500Ms: sustained.p95Ms < 1500,
    p99Below3000Ms: sustained.p99Ms < 3000,
  };
  report = {
    runId,
    startedAt: runStartedAt,
    completedAt: new Date().toISOString(),
    target: parsedBaseUrl.origin,
    configuration: { sessionCount, durationSeconds, loginRate, loginIntervalMs, thinkTimeMs, timeoutMs },
    methodology: 'Una identidad técnica, 120 sesiones Auth y dispositivos independientes; un bootstrap por sesión y navegación UI ponderada, posterior al bootstrap y de solo lectura, por ventas, compras, entidades, organización, bancos, activos y opciones contables.',
    bootstrap: { overall: summarize(bootstrapRecords), byEndpoint: groupedSummary(bootstrapRecords, 'label'), server: bootstrapServerMetrics },
    workload: {
      elapsedSeconds: Number(workloadElapsedSeconds.toFixed(3)),
      overall: { ...summarize(workloadRecords), rps: Number((workloadRecords.length / workloadElapsedSeconds).toFixed(3)) },
      sustained,
      byPhase: groupedSummary(workloadRecords, 'phase'),
      byEndpoint: groupedSummary(workloadRecords, 'label'),
      server: workloadServerMetrics,
    },
    criteria,
    passed: Object.values(criteria).every(Boolean),
  };
} catch (cause) {
  primaryFailure = cause;
} finally {
  try { await restoreTechnicalUser(); }
  catch (cause) { if (primaryFailure) cleanupFailure = cause; else primaryFailure = cause; }
  if (databaseConnected) await database.end().catch(() => undefined);
}

if (report) {
  report.cleanup = cleanupResult;
  if (outputFile) {
    await mkdir(dirname(outputFile), { recursive: true });
    await writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }
  console.log(JSON.stringify({
    runId: report.runId,
    target: report.target,
    configuration: report.configuration,
    bootstrap: report.bootstrap.overall,
    sustained: report.workload.sustained,
    criteria: report.criteria,
    passed: report.passed,
    cleanup: report.cleanup,
    outputFile,
  }, null, 2));
}
if (primaryFailure) {
  throw new Error(`${sanitizedMessage(primaryFailure instanceof Error ? primaryFailure.message : primaryFailure)}${cleanupFailure ? ` Limpieza: ${sanitizedMessage(cleanupFailure.message)}` : ''}`);
}

}

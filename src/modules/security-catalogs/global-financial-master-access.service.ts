import { fetchSupabase, getSupabaseConfig } from '../../core/database/supabase.client.js';

type Action = 'view' | 'create' | 'edit' | 'delete';
const masters = new Map([
  ['accounting:account-groups', { table: 'account_group', primaryKey: 'group_id' }],
  ['banking:banks', { table: 'banks', primaryKey: 'bank_id' }],
  ['configuration:payment-methods', { table: 'payment_methods', primaryKey: 'payment_method_id' }],
  ['configuration:payment-terms', { table: 'payment_terms', primaryKey: 'term_id' }]
]);

class GlobalFinancialMasterError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'GlobalFinancialMasterError';
  }
}

export function globalFinancialMasterResource(area: string, slug: string, table?: string): string | null {
  const resource = area + ':' + slug;
  if (!masters.has(resource) && [...masters.values()].some(master => master.table === table)) {
    throw new GlobalFinancialMasterError('El catálogo no es válido.', 400);
  }
  return masters.has(resource) ? resource : null;
}

function dbError(status: number, payload: unknown): never {
  const code = payload && typeof payload === 'object' && 'code' in payload ? String(payload.code) : '';
  const denied = status === 403 || code === '42501';
  const invalid = status === 400 || status === 409
    || ['22023', '22P02', '23502', '23503', '23505', '23514', 'P0001'].includes(code);
  const responseStatus = status === 401 ? 401 : denied ? 403 : invalid ? 400 : status === 503 ? 503 : 500;
  const message = responseStatus === 401 ? 'Debe iniciar sesión.'
    : responseStatus === 403 ? 'El rol activo no tiene permiso para esta operación del catálogo.'
    : responseStatus === 400 ? 'Los datos del catálogo no son válidos o tienen referencias relacionadas.'
    : 'No fue posible completar la operación del catálogo.';
  throw new GlobalFinancialMasterError(message, responseStatus);
}

export async function assertGlobalFinancialMasterAccess(resource: string, token: string, action: Action) {
  if (!masters.has(resource) || !['view', 'create', 'edit', 'delete'].includes(action)) {
    throw new GlobalFinancialMasterError('Catálogo u operación no válidos.', 400);
  }
  if (!/^Bearer\s+\S+$/i.test(token || '')) throw new GlobalFinancialMasterError('Debe iniciar sesión.', 401);
  // The access-matrix module imports the catalogs; resolve its guard after initialization.
  const { assertRoleAccess } = await import('./role-access-matrix.module.js');
  try {
    await assertRoleAccess(token, resource, 'view');
    if (action !== 'view') await assertRoleAccess(token, resource, action);
    if (resource === 'accounting:account-groups' && action === 'edit') {
      await assertRoleAccess(token, 'accounting:chart-accounts', 'view');
      await assertRoleAccess(token, 'accounting:chart-accounts', 'edit');
    } else if (resource === 'accounting:account-groups' && action === 'delete') {
      // FK reparenting requires group edit, without recursing into chart edit.
      await assertRoleAccess(token, resource, 'edit');
    }
  } catch (error) {
    dbError(error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500, null);
  }
}

export function assertGlobalFinancialMasterId(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new GlobalFinancialMasterError('El registro no es válido.', 400);
}

export async function globalFinancialMasterRequest<T>(
  resource: string, token: string, query = '', init: RequestInit = {}, onResponse?: (response: Response) => void
): Promise<T> {
  const catalog = masters.get(resource);
  const method = (init.method ?? 'GET').toUpperCase();
  const action = ({ GET: 'view', POST: 'create', PATCH: 'edit', DELETE: 'delete' } as const)[
    method as 'GET' | 'POST' | 'PATCH' | 'DELETE'
  ];
  if (!catalog || !action || (query && !query.startsWith('?')) || /[\x00-\x20\x7f#]/.test(query)) {
    throw new GlobalFinancialMasterError('Catálogo u operación no válidos.', 400);
  }
  await assertGlobalFinancialMasterAccess(resource, token, action);
  const config = getSupabaseConfig();
  if (!config) throw new GlobalFinancialMasterError('El catálogo no está disponible.', 503);
  const headers = new Headers(init.headers);
  headers.set('apikey', config.anonKey);
  headers.set('Authorization', token);
  headers.set('Content-Type', 'application/json');
  if (method !== 'GET') headers.set('Prefer', 'return=representation');
  try {
    const response = await fetchSupabase(new URL('/rest/v1/' + catalog.table + query, config.url), {
      ...init, method, headers, redirect: 'error'
    });
    onResponse?.(response);
    const raw = response.status === 204 ? '' : await response.text();
    let payload: unknown;
    try { payload = raw ? JSON.parse(raw) : null; }
    catch { dbError(response.status, null); }
    if (!response.ok) dbError(response.status, payload);
    if (method !== 'GET') {
      if (!Array.isArray(payload) || payload.length !== 1 || !payload[0]
          || typeof payload[0] !== 'object' || Array.isArray(payload[0])) {
        throw new GlobalFinancialMasterError('El registro no está disponible o ya cambió. Actualice el catálogo e intente nuevamente.', 404);
      }
      // The internal DELETE representation confirms the row count only.
      // Keep the existing external delete contract; never return the old row.
      if (method === 'DELETE') return null as T;
    }
    return payload as T;
  } catch (error) {
    if (error instanceof GlobalFinancialMasterError) throw error;
    dbError(error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500, null);
  }
}

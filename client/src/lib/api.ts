/**
 * Data access. Pages keep calling REST-style paths (GET('/api/accounts'), POST('/api/transfers', body)…);
 * this module maps each one onto a Supabase RPC function (supabase/migrations/0003-0004).
 * All business rules and validation run inside the database; errors come back with
 * errcode P0001, message = text for the user, hint = form field name.
 */
import { sb } from './supabase.ts';

export class ApiError extends Error {
  status: number;
  fields: Record<string, string>;
  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void): void { onUnauthorized = fn; }

type Q = Record<string, string>;
type Handler = (m: string[], q: Q, body: any) => [fn: string, args?: Record<string, unknown>] | Promise<unknown>;

const n = (s: string) => Number(s);
/** query-string filters → jsonb params (numbers where the API expects ids) */
function filters(q: Q): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(q)) out[k] = /Id$|^(limit|offset|year)$/.test(k) ? Number(v) : v;
  return out;
}

const routes: [method: string, pattern: RegExp, h: Handler][] = [
  ['GET', /^\/api\/people$/, () => ['list_people']],
  ['POST', /^\/api\/people$/, (_m, _q, b) => ['save_person', { p: b }]],
  ['PUT', /^\/api\/people\/(\d+)$/, (m, _q, b) => ['save_person', { p: { ...b, id: n(m[1]) } }]],
  ['DELETE', /^\/api\/people\/(\d+)$/, (m) => ['delete_person', { p_id: n(m[1]) }]],

  ['GET', /^\/api\/categories$/, () => ['list_categories']],
  ['POST', /^\/api\/categories$/, (_m, _q, b) => ['save_category', { p: b }]],
  ['PUT', /^\/api\/categories\/(\d+)$/, (m, _q, b) => ['save_category', { p: { ...b, id: n(m[1]) } }]],
  ['DELETE', /^\/api\/categories\/(\d+)$/, (m) => ['delete_category', { p_id: n(m[1]) }]],

  ['GET', /^\/api\/accounts$/, () => ['list_accounts']],
  ['POST', /^\/api\/accounts$/, (_m, _q, b) => ['save_account', { p: b }]],
  ['PUT', /^\/api\/accounts\/(\d+)$/, (m, _q, b) => ['save_account', { p: { ...b, id: n(m[1]) } }]],
  ['DELETE', /^\/api\/accounts\/(\d+)$/, (m) => ['delete_account', { p_id: n(m[1]) }]],

  ['GET', /^\/api\/movements$/, (_m, q) => ['list_movements', { p: filters(q) }]],
  ['POST', /^\/api\/transactions$/, (_m, _q, b) => ['save_transaction', { p: b }]],
  ['PUT', /^\/api\/transactions\/(\d+)$/, (m, _q, b) => ['save_transaction', { p: { ...b, id: n(m[1]) } }]],
  ['PATCH', /^\/api\/transactions\/(\d+)\/status$/, (m, _q, b) => ['set_transaction_status', { p_id: n(m[1]), p_status: b.status }]],
  ['DELETE', /^\/api\/transactions\/(\d+)$/, (m, q) => ['delete_transaction', { p_id: n(m[1]), p_scope: q.scope ?? 'one' }]],

  ['POST', /^\/api\/transfers$/, (_m, _q, b) => ['save_transfer', { p: b }]],
  ['PUT', /^\/api\/transfers\/(\d+)$/, (m, _q, b) => ['save_transfer', { p: { ...b, id: n(m[1]) } }]],
  ['PATCH', /^\/api\/transfers\/(\d+)\/status$/, (m, _q, b) => ['set_transfer_status', { p_id: n(m[1]), p_status: b.status }]],
  ['DELETE', /^\/api\/transfers\/(\d+)$/, (m, q) => ['delete_transfer', { p_id: n(m[1]), p_scope: q.scope ?? 'one' }]],

  ['GET', /^\/api\/cards$/, () => ['list_cards']],
  ['POST', /^\/api\/cards$/, (_m, _q, b) => ['save_card', { p: b }]],
  ['PUT', /^\/api\/cards\/(\d+)$/, (m, _q, b) => ['save_card', { p: { ...b, id: n(m[1]) } }]],
  ['DELETE', /^\/api\/cards\/(\d+)$/, (m) => ['delete_card', { p_id: n(m[1]) }]],
  ['GET', /^\/api\/cards\/(\d+)\/invoices$/, (m) => ['list_invoices', { p_card: n(m[1]) }]],
  ['GET', /^\/api\/invoices\/(\d+)$/, (m) => ['invoice_detail', { p_id: n(m[1]) }]],
  ['POST', /^\/api\/invoices\/(\d+)\/payments$/, (m, _q, b) => ['pay_invoice', { p_invoice: n(m[1]), p: b }]],
  ['DELETE', /^\/api\/payments\/(\d+)$/, (m) => ['delete_payment', { p_id: n(m[1]) }]],

  ['GET', /^\/api\/purchases\/(\d+)$/, (m) => ['purchase_detail', { p_id: n(m[1]) }]],
  ['POST', /^\/api\/purchases$/, (_m, _q, b) => ['save_purchase', { p: b }]],
  ['PUT', /^\/api\/purchases\/(\d+)$/, (m, _q, b) => ['save_purchase', { p: { ...b, id: n(m[1]) } }]],
  ['PATCH', /^\/api\/purchases\/(\d+)\/status$/, (m, _q, b) => ['set_purchase_status', { p_id: n(m[1]), p_status: b.status }]],
  ['DELETE', /^\/api\/purchases\/(\d+)$/, (m) => ['delete_purchase', { p_id: n(m[1]) }]],

  ['GET', /^\/api\/dashboard$/, (_m, q) => ['dashboard', { p: filters(q) }]],
  ['GET', /^\/api\/reports\/years$/, (_m, q) => ['report_years', { p: filters(q) }]],
  ['GET', /^\/api\/reports\/annual$/, (_m, q) => ['report_annual', { p: filters(q) }]],
  ['GET', /^\/api\/reports\/breakdown$/, (_m, q) => ['report_breakdown', { p: filters(q) }]],
  ['GET', /^\/api\/reports\/balances$/, (_m, q) => ['report_balances', { p: filters(q) }]],
  ['GET', /^\/api\/reports\/transfers$/, (_m, q) => ['report_transfers', { p: filters(q) }]],
  ['GET', /^\/api\/reports\/cards$/, (_m, q) => ['report_cards', { p: filters(q) }]],

  ['GET', /^\/api\/settlements$/, (_m, q) => ['settlements', { p: filters(q) }]],
  ['POST', /^\/api\/settlements\/adjustments$/, (_m, _q, b) => ['create_adjustment', { p: b }]],
  ['DELETE', /^\/api\/settlements\/adjustments\/(\d+)$/, (m) => ['delete_adjustment', { p_id: n(m[1]) }]],

  ['GET', /^\/api\/household$/, () => ['household_info']],
  ['POST', /^\/api\/household$/, (_m, _q, b) => ['create_household', { p: b }]],
  ['POST', /^\/api\/household\/join$/, (_m, _q, b) => ['join_household', { p: b }]],
  ['POST', /^\/api\/household\/invites$/, () => ['create_invite']],
];

export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  let res;
  try {
    res = await sb().rpc(fn, args);
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Verifique sua internet.');
  }
  const { data, error, status } = res;
  if (error) {
    if (error.code === 'P0001') {
      const fields: Record<string, string> = error.hint ? { [error.hint]: error.message } : {};
      throw new ApiError(422, error.message, fields);
    }
    if (status === 401 || error.code === 'PGRST301' || /JWT/i.test(error.message)) {
      onUnauthorized?.();
      throw new ApiError(401, 'Sessão expirada. Entre novamente.');
    }
    if (status === 0 || /fetch/i.test(error.message)) throw new ApiError(0, 'Sem conexão com o servidor. Verifique sua internet.');
    if (error.code === 'PGRST202') throw new ApiError(500, 'O banco de dados não está atualizado: execute as migrações do Supabase.');
    throw new ApiError(status || 500, 'Erro inesperado. Tente novamente.');
  }
  return data as T;
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const [pathname, search = ''] = path.split('?');
  const q = Object.fromEntries(new URLSearchParams(search)) as Q;
  for (const [mth, re, h] of routes) {
    if (mth !== method) continue;
    const m = re.exec(pathname);
    if (!m) continue;
    const r = h(m, q, body ?? {});
    if (r instanceof Promise) return r as Promise<T>;
    const [fn, args] = r as [string, Record<string, unknown>?];
    return rpc<T>(fn, args);
  }
  throw new ApiError(404, `Rota desconhecida: ${method} ${pathname}`);
}

export const GET = <T,>(p: string) => api<T>('GET', p);
export const POST = <T,>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const PUT = <T,>(p: string, b: unknown) => api<T>('PUT', p, b);
export const PATCH = <T,>(p: string, b: unknown) => api<T>('PATCH', p, b);
export const DEL = <T,>(p: string) => api<T>('DELETE', p);

export function qs(params: Record<string, string | number | null | undefined>): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
}

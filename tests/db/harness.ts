/**
 * Test harness: calls the Supabase RPC functions exactly as PostgREST would —
 * one transaction per call, role `authenticated`, JWT `sub` = the user's id.
 * Needs a Postgres with the migrations applied (scripts/sql-reset.sh).
 */
import pg from 'pg';
import { after } from 'node:test';
import { randomUUID } from 'node:crypto';

pg.types.setTypeParser(20, (v) => Number(v)); // bigint ids → number (values stay < 2^53)
const pool = new pg.Pool({
  connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tester:tester@localhost:5432/fin_test',
  max: 4,
});
after(() => pool.end());

export class RpcError extends Error {
  field: string | undefined;
  constructor(message: string, field?: string) { super(message); this.field = field; }
}

export type User = { id: string; rpc: <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>; select: <T = any>(sql: string, params?: unknown[]) => Promise<T[]> };

async function asUser<T>(uid: string, work: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    await c.query('set local role authenticated');
    const out = await work(c);
    await c.query('commit');
    return out;
  } catch (e: any) {
    await c.query('rollback').catch(() => {});
    if (e?.code === 'P0001') throw new RpcError(e.message, e.hint || undefined);
    throw e;
  } finally {
    c.release();
  }
}

export function user(id: string): User {
  return {
    id,
    rpc: (fn, args = {}) => asUser(id, async (c) => {
      const keys = Object.keys(args);
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
      const r = await c.query(sql, keys.map((k) => {
        const v = args[k];
        return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
      }));
      return r.rows[0].r;
    }),
    select: (sql, params = []) => asUser(id, async (c) => (await c.query(sql, params)).rows),
  };
}

/** New auth user with their own household (like sign-up + "create family"). */
export async function newHousehold(name = 'Tester') {
  const id = randomUUID();
  await pool.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id.slice(0, 8)}@ex.com`]);
  const u = user(id);
  const hh = await u.rpc<number>('create_household', { p: { name } });
  const cats = await u.rpc<{ id: number; name: string }[]>('list_categories');
  return { u, hh: Number(hh), cat: (n: string) => cats.find((c) => c.name === n)!.id };
}

export async function newAuthUser() {
  const id = randomUUID();
  await pool.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id.slice(0, 8)}@ex.com`]);
  return user(id);
}

/** Superuser query (bypasses RLS) for white-box assertions. */
export const sql = async <T = any>(q: string, params: unknown[] = []) => (await pool.query(q, params)).rows as T[];

export const num = (v: unknown) => Number(v);

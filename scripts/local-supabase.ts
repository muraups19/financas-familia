/**
 * Local stand-in for a Supabase project, for development and the e2e test ONLY.
 * Implements the slice of GoTrue (/auth/v1) and PostgREST (/rest/v1/rpc) that the client
 * uses, on top of a local Postgres with tests/sql/supabase_stub.sql + supabase/migrations.
 * Production always talks to a real Supabase project.
 *
 *   node scripts/local-supabase.ts            (PORT=54321, TEST_DATABASE_URL=postgres://…)
 */
import http from 'node:http';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import pg from 'pg';

const PORT = Number(process.env.PORT ?? 54321);
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tester:tester@localhost:5432/fin_test' });
const refreshTokens = new Map<string, string>(); // token → user id

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function accessToken(u: { id: string; email: string }) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return { token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp })}.local`, exp };
}
function userFromToken(h: string | undefined): string | null {
  const t = h?.replace(/^Bearer /, '').split('.');
  if (!t || t.length !== 3) return null;
  try {
    const p = JSON.parse(Buffer.from(t[1], 'base64url').toString());
    return p.role === 'authenticated' && p.exp > Date.now() / 1000 ? p.sub : null;
  } catch { return null; }
}
const hash = (pw: string) => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`; };
const verify = (pw: string, stored: string) => { const [salt, h] = stored.split(':'); return timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(pw, salt, 32)); };

async function userJson(id: string) {
  const { rows: [u] } = await pool.query('select id, email, raw_user_meta_data, created_at from auth.users where id = $1', [id]);
  return u && { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.raw_user_meta_data ?? {}, app_metadata: { provider: 'email' }, created_at: u.created_at, email_confirmed_at: u.created_at };
}
async function session(id: string) {
  const user = await userJson(id);
  const { token, exp } = accessToken(user);
  const refresh = randomBytes(16).toString('hex');
  refreshTokens.set(refresh, id);
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refresh, user };
}

async function rpc(uid: string | null, fn: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  if (!/^[a-z_]+$/.test(fn) || keys.some((k) => !/^[a-z_]+$/.test(k))) throw Object.assign(new Error('bad name'), { code: 'PGRST202' });
  const c = await pool.connect();
  try {
    await c.query('begin');
    if (uid) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    const r = await c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
      keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
    await c.query('commit');
    return r.rows[0].r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

const server = http.createServer(async (req, res) => {
  const send = (status: number, body?: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' });
    res.end(body === undefined || status === 204 ? '' : JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(204);
  const url = new URL(req.url ?? '/', 'http://x');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const uid = userFromToken(req.headers.authorization);
  try {
    const p = url.pathname;
    if (p === '/auth/v1/settings') return send(200, { external: { email: true } });
    if (p === '/auth/v1/signup' && req.method === 'POST') {
      if (String(body.password ?? '').length < 8) return send(422, { code: 'weak_password', msg: 'Password should be at least 8 characters', message: 'Password should be at least 8 characters' });
      const exists = await pool.query('select 1 from auth.users where email = $1', [body.email]);
      if (exists.rowCount) return send(422, { code: 'user_already_exists', msg: 'User already registered', message: 'User already registered' });
      const { rows: [u] } = await pool.query('insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning id', [body.email, hash(body.password), body.data ?? {}]);
      return send(200, await session(u.id));
    }
    if (p === '/auth/v1/token' && req.method === 'POST') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const id = refreshTokens.get(body.refresh_token);
        return id ? send(200, await session(id)) : send(400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' });
      }
      const { rows: [u] } = await pool.query('select id, encrypted_password from auth.users where email = $1', [body.email]);
      if (!u || !verify(body.password ?? '', u.encrypted_password)) return send(400, { code: 'invalid_credentials', error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
      return send(200, await session(u.id));
    }
    if (p === '/auth/v1/user') {
      if (!uid) return send(401, { code: 'no_authorization', message: 'invalid JWT' });
      if (req.method === 'PUT' && body.password) await pool.query('update auth.users set encrypted_password = $2 where id = $1', [uid, hash(body.password)]);
      return send(200, await userJson(uid));
    }
    if (p === '/auth/v1/logout') return send(204);
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(p);
    if (m && req.method === 'POST') {
      return send(200, await rpc(uid, m[1], body));
    }
    send(404, { message: 'not found' });
  } catch (e: any) {
    if (e.code === 'P0001') return send(400, { code: 'P0001', message: e.message, hint: e.hint ?? null, details: null });
    if (e.code === '42883' || e.code === 'PGRST202') return send(404, { code: 'PGRST202', message: 'Could not find the function' });
    if (e.code === '42501') return send(403, { code: '42501', message: 'permission denied' });
    console.error(e);
    send(500, { code: e.code ?? 'XX000', message: 'internal error' });
  }
});
server.listen(PORT, () => console.log(`local supabase stand-in on http://localhost:${PORT}`));

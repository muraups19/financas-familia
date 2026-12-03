import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { openDb } from '../server/db.ts';
import { createApp } from '../server/app.ts';

async function withServer(fn: (base: string) => Promise<void>) {
  delete process.env.ALLOW_SIGNUP;
  const db = openDb(':memory:');
  const app = createApp(db);
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  try { await fn(base); } finally { app.close(); }
}

function client(base: string) {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'X-Requested-With': 'fetch' }) => {
    const res = await fetch(base + path, {
      method, headers: { ...headers, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json() as Record<string, any> };
  };
}

test('auth, CSRF guard, validation and full flow over HTTP', async () => {
  await withServer(async (base) => {
    const call = client(base);
    assert.equal((await call('GET', '/api/people')).status, 401);
    assert.equal((await call('POST', '/api/auth/register', { email: 'g@ex.com', password: 'short', name: 'G' })).status, 422);
    const reg = await call('POST', '/api/auth/register', { email: 'g@ex.com', password: 'password123', name: 'Grasielli' });
    assert.equal(reg.status, 200);
    // signup closes after the first user
    const other = client(base);
    assert.equal((await other('POST', '/api/auth/register', { email: 'x@ex.com', password: 'password123', name: 'X' })).status, 409);
    // CSRF header required
    assert.equal((await call('POST', '/api/people', { name: 'Mãe' }, {})).status, 403);
    const p = await call('POST', '/api/people', { name: 'Mãe' });
    assert.equal(p.status, 200);
    const bad = await call('POST', '/api/accounts', { institution: '', type: 'checking' });
    assert.equal(bad.status, 422);
    assert.ok(bad.json.fields.institution);
    const acc = await call('POST', '/api/accounts', { institution: 'Bradesco', name: 'Mãe', type: 'checking', usageMode: 'exclusive', userIds: [p.json.id], initialBalance: 10000, initialBalanceDate: '2026-01-01' });
    assert.equal(acc.status, 200);
    const tx = await call('POST', '/api/transactions', { kind: 'expense', accountId: acc.json.id, amount: 2500, date: '2026-02-01', description: 'Mercado', responsiblePersonId: p.json.id });
    assert.equal(tx.status, 200);
    const dash = await call('GET', '/api/dashboard?from=2026-02-01&to=2026-02-28');
    assert.equal(dash.json.totals.expense, 2500);
    assert.equal(dash.json.balance.consolidated, 7500);
    // logout then login
    await call('POST', '/api/auth/logout');
    assert.equal((await call('GET', '/api/people')).status, 401);
    assert.equal((await call('POST', '/api/auth/login', { email: 'g@ex.com', password: 'wrongpass' })).status, 409);
    assert.equal((await call('POST', '/api/auth/login', { email: 'G@ex.com', password: 'password123' })).status, 200);
    assert.equal((await call('GET', '/api/people')).json.length, 1);
  });
});

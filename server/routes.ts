import type { DB } from './db.ts';
import { Router, HttpError, type Ctx } from './http.ts';
import * as auth from './auth.ts';
import * as people from './services/people.ts';
import * as categories from './services/categories.ts';
import * as accounts from './services/accounts.ts';
import * as txs from './services/transactions.ts';
import * as transfers from './services/transfers.ts';
import * as cards from './services/cards.ts';
import * as reports from './services/reports.ts';
import * as settle from './services/settlements.ts';
import { V } from '../shared/validation.ts';
import { all } from './db.ts';

export const SESSION_COOKIE = 'ff_session';

function idParam(ctx: Ctx, key = 'id'): number {
  const n = Number(ctx.params[key]);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Identificador inválido');
  return n;
}

function scope(ctx: Ctx): 'one' | 'future' {
  return ctx.query.get('scope') === 'future' ? 'future' : 'one';
}

function sessionCookie(token: string, maxAge: number): string {
  const secure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function buildRouter(db: DB) {
  const pub = new Router(); // no session required
  const priv = new Router(); // handlers receive the household id

  // ---- auth ----
  pub.get('/api/auth/me', (ctx) => {
    const u = auth.userFromToken(db, ctx.cookies[SESSION_COOKIE]);
    return { user: u, signupAllowed: auth.signupAllowed(db) };
  });
  pub.post('/api/auth/register', (ctx) => {
    const userId = auth.register(db, ctx.body);
    const token = auth.createSession(db, userId);
    ctx.res.setHeader('Set-Cookie', sessionCookie(token, 30 * 86400));
    return { user: auth.userFromToken(db, token) };
  });
  pub.post('/api/auth/login', (ctx) => {
    const key = `${ctx.ip}:${String((ctx.body as Record<string, unknown>)?.email ?? '').toLowerCase()}`;
    auth.checkRateLimit(key);
    let userId: number;
    try { userId = auth.login(db, ctx.body); } catch (e) { auth.recordFailure(key); throw e; }
    auth.clearFailures(key);
    const token = auth.createSession(db, userId);
    ctx.res.setHeader('Set-Cookie', sessionCookie(token, 30 * 86400));
    return { user: auth.userFromToken(db, token) };
  });
  pub.post('/api/auth/logout', (ctx) => {
    auth.destroySession(db, ctx.cookies[SESSION_COOKIE]);
    ctx.res.setHeader('Set-Cookie', sessionCookie('', 0));
    return { ok: true };
  });

  type PH = (ctx: Ctx, hh: number, user: auth.SessionUser) => unknown;
  const r = {
    get: (p: string, h: PH) => priv.get(p, h as never),
    post: (p: string, h: PH) => priv.post(p, h as never),
    put: (p: string, h: PH) => priv.put(p, h as never),
    patch: (p: string, h: PH) => priv.patch(p, h as never),
    delete: (p: string, h: PH) => priv.delete(p, h as never),
  };

  // ---- household / members ----
  r.get('/api/household/members', (_c, hh) => all(db, 'SELECT id, name, email, created_at FROM users WHERE household_id = ? ORDER BY id', hh));
  r.post('/api/household/members', (c, hh) => ({ id: auth.addMember(db, hh, c.body) }));
  r.post('/api/auth/password', (c, _hh, u) => { auth.changePassword(db, u.id, c.body); return { ok: true }; });

  // ---- people ----
  r.get('/api/people', (_c, hh) => people.listPeople(db, hh));
  r.post('/api/people', (c, hh) => ({ id: people.createPerson(db, hh, c.body) }));
  r.put('/api/people/:id', (c, hh) => { people.updatePerson(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/people/:id', (c, hh) => { people.deletePerson(db, hh, idParam(c)); return { ok: true }; });

  // ---- categories ----
  r.get('/api/categories', (_c, hh) => categories.listCategories(db, hh));
  r.post('/api/categories', (c, hh) => ({ id: categories.createCategory(db, hh, c.body) }));
  r.put('/api/categories/:id', (c, hh) => { categories.updateCategory(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/categories/:id', (c, hh) => { categories.deleteCategory(db, hh, idParam(c)); return { ok: true }; });

  // ---- accounts ----
  r.get('/api/accounts', (_c, hh) => accounts.listAccounts(db, hh));
  r.post('/api/accounts', (c, hh) => ({ id: accounts.createAccount(db, hh, c.body) }));
  r.put('/api/accounts/:id', (c, hh) => { accounts.updateAccount(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/accounts/:id', (c, hh) => { accounts.deleteAccount(db, hh, idParam(c)); return { ok: true }; });

  // ---- movements (income / expense) ----
  r.get('/api/movements', (c, hh) => {
    const q = c.query;
    const v = new V(Object.fromEntries(q.entries()));
    const f = {
      from: v.date('from'), to: v.date('to'), accountId: v.id('accountId'),
      personId: q.get('personId') === '0' ? 0 : v.id('personId'), categoryId: v.id('categoryId'),
      kind: v.enumOf('kind', ['income', 'expense', 'transfer', 'card_payment', 'card_purchase'] as const),
      status: v.enumOf('status', ['pending', 'confirmed', 'cancelled'] as const),
      q: v.string('q', { max: 80 }), limit: v.int('limit', { min: 1, max: 1000 }) ?? 200, offset: v.int('offset', { min: 0 }) ?? 0,
    };
    v.done();
    return txs.listMovements(db, hh, f);
  });
  r.post('/api/transactions', (c, hh) => ({ ids: txs.createTransaction(db, hh, c.body) }));
  r.put('/api/transactions/:id', (c, hh) => { txs.updateTransaction(db, hh, idParam(c), c.body); return { ok: true }; });
  r.patch('/api/transactions/:id/status', (c, hh) => { txs.setTransactionStatus(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/transactions/:id', (c, hh) => ({ deleted: txs.deleteTransaction(db, hh, idParam(c), scope(c)) }));

  // ---- transfers ----
  r.get('/api/transfers/:id', (c, hh) => transfers.getTransfer(db, hh, idParam(c)));
  r.post('/api/transfers', (c, hh) => ({ ids: transfers.createTransfer(db, hh, c.body) }));
  r.put('/api/transfers/:id', (c, hh) => { transfers.updateTransfer(db, hh, idParam(c), c.body); return { ok: true }; });
  r.patch('/api/transfers/:id/status', (c, hh) => { transfers.setTransferStatus(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/transfers/:id', (c, hh) => ({ deleted: transfers.deleteTransfer(db, hh, idParam(c), scope(c)) }));

  // ---- cards ----
  r.get('/api/cards', (_c, hh) => cards.listCards(db, hh));
  r.post('/api/cards', (c, hh) => ({ id: cards.createCard(db, hh, c.body) }));
  r.put('/api/cards/:id', (c, hh) => { cards.updateCard(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/cards/:id', (c, hh) => { cards.deleteCard(db, hh, idParam(c)); return { ok: true }; });
  r.get('/api/cards/:id/invoices', (c, hh) => cards.listInvoices(db, hh, idParam(c)));
  r.get('/api/invoices', (_c, hh) => cards.listInvoices(db, hh));
  r.get('/api/invoices/:id', (c, hh) => cards.getInvoiceDetail(db, hh, idParam(c)));
  r.post('/api/invoices/:id/payments', (c, hh) => ({ id: cards.payInvoice(db, hh, idParam(c), c.body) }));
  r.delete('/api/payments/:id', (c, hh) => { cards.deletePayment(db, hh, idParam(c)); return { ok: true }; });
  r.get('/api/purchases/:id', (c, hh) => cards.getPurchase(db, hh, idParam(c)));
  r.post('/api/purchases', (c, hh) => ({ id: cards.createPurchase(db, hh, c.body) }));
  r.put('/api/purchases/:id', (c, hh) => { cards.updatePurchase(db, hh, idParam(c), c.body); return { ok: true }; });
  r.patch('/api/purchases/:id/status', (c, hh) => { cards.setPurchaseStatus(db, hh, idParam(c), c.body); return { ok: true }; });
  r.delete('/api/purchases/:id', (c, hh) => { cards.deletePurchase(db, hh, idParam(c)); return { ok: true }; });

  // ---- dashboard & reports ----
  r.get('/api/dashboard', (c, hh) => reports.dashboard(db, hh, reports.parseFilters(c.query)));
  r.get('/api/reports/years', (c, hh) => reports.yearsOverview(db, hh, reports.parseFilters(c.query)));
  r.get('/api/reports/annual', (c, hh) => {
    const v = new V(Object.fromEntries(c.query.entries()));
    const year = v.int('year', { required: true, min: 1900, max: 2200 })!;
    v.done();
    return reports.annual(db, hh, year, reports.parseFilters(c.query));
  });
  r.get('/api/reports/breakdown', (c, hh) => {
    const v = new V(Object.fromEntries(c.query.entries()));
    const group = v.enumOf('group', ['person', 'category', 'account', 'bank', 'card', 'funder'] as const, { required: true })!;
    v.done();
    const f = reports.parseFilters(c.query);
    return { group, rows: reports.breakdown(db, hh, f, group), totals: reports.totals(db, hh, f) };
  });
  r.get('/api/reports/balances', (c, hh) => reports.balanceEvolution(db, hh, reports.parseFilters(c.query)));
  r.get('/api/reports/transfers', (c, hh) => reports.transferReport(db, hh, reports.parseFilters(c.query)));
  r.get('/api/reports/cards', (c, hh) => reports.cardReport(db, hh, reports.parseFilters(c.query)));

  // ---- settlements ----
  r.get('/api/settlements', (c, hh) => {
    const v = new V(Object.fromEntries(c.query.entries()));
    const f = { from: v.date('from'), to: v.date('to') };
    v.done();
    return settle.settlements(db, hh, f);
  });
  r.post('/api/settlements/adjustments', (c, hh) => ({ id: settle.createAdjustment(db, hh, c.body) }));
  r.delete('/api/settlements/adjustments/:id', (c, hh) => { settle.deleteAdjustment(db, hh, idParam(c)); return { ok: true }; });

  return { pub, priv };
}

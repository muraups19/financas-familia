import { type DB, all, get } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { addMonths, monthsBetween, monthKey, todayISO, monthStart, monthEnd } from '../../shared/dates.ts';
import { accountBalances, monthlyBalances } from './balances.ts';
import { listInvoices } from './cards.ts';

/**
 * Single reporting engine. Every income/expense figure in the app (dashboard, reports, settlements,
 * transaction totals) is derived from the v_flows view so numbers are always consistent:
 *   - only confirmed rows count (pending rows are reported separately as "projected")
 *   - transfers and card invoice payments never appear in income/expense
 *   - card purchases count per installment on the invoice due date
 */
export interface Filters { from: string; to: string; personId: number | null; accountId: number | null; categoryId: number | null }

export function parseFilters(q: URLSearchParams, defaults?: { from: string; to: string }): Filters {
  const raw: Record<string, unknown> = Object.fromEntries(q.entries());
  const v = new V(raw);
  const today = todayISO();
  const from = v.date('from') ?? defaults?.from ?? monthStart(today);
  const to = v.date('to') ?? defaults?.to ?? monthEnd(today);
  // personId=0 → transactions with no assigned person
  const personId = raw.personId === '0' ? 0 : v.id('personId');
  const accountId = v.id('accountId');
  const categoryId = v.id('categoryId');
  if (from > to) v.fail('to', 'A data final deve ser posterior à inicial');
  v.done();
  return { from, to, personId, accountId, categoryId };
}

function flowWhere(f: Partial<Filters>, alias = 'f'): { sql: string; params: (string | number)[] } {
  const w: string[] = [`${alias}.status = 'confirmed'`];
  const p: (string | number)[] = [];
  if (f.from) { w.push(`${alias}.date >= ?`); p.push(f.from); }
  if (f.to) { w.push(`${alias}.date <= ?`); p.push(f.to); }
  if (f.personId === 0) w.push(`${alias}.person_id IS NULL`);
  else if (f.personId) { w.push(`${alias}.person_id = ?`); p.push(f.personId); }
  if (f.accountId) { w.push(`${alias}.via_account_id = ?`); p.push(f.accountId); }
  if (f.categoryId) { w.push(`${alias}.category_id = ?`); p.push(f.categoryId); }
  return { sql: w.join(' AND '), params: p };
}

export function totals(db: DB, hh: number, f: Partial<Filters>): { income: number; expense: number; result: number } {
  const w = flowWhere(f);
  const r = get<{ income: number; expense: number }>(db, `
    SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) AS income,
           COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) AS expense
    FROM v_flows f WHERE f.household_id = ? AND ${w.sql}`, hh, ...w.params)!;
  return { ...r, result: r.income - r.expense };
}

export function monthlySeries(db: DB, hh: number, f: Partial<Filters>, months: string[]) {
  const w = flowWhere({ ...f, from: months[0] + '-01', to: months[months.length - 1] + '-31' });
  const rows = all<{ ym: string; income: number; expense: number }>(db, `
    SELECT substr(f.date,1,7) AS ym,
      COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) AS income,
      COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) AS expense
    FROM v_flows f WHERE f.household_id = ? AND ${w.sql} GROUP BY ym`, hh, ...w.params);
  const by = new Map(rows.map((r) => [r.ym, r]));
  return months.map((m) => {
    const r = by.get(m);
    const income = r?.income ?? 0, expense = r?.expense ?? 0;
    return { month: m, income, expense, result: income - expense };
  });
}

export type GroupBy = 'person' | 'category' | 'account' | 'bank' | 'card' | 'funder';

export function breakdown(db: DB, hh: number, f: Partial<Filters>, group: GroupBy) {
  const w = flowWhere(f);
  const key = {
    person: 'f.person_id',
    funder: 'f.funder_person_id',
    category: 'f.category_id',
    account: 'f.via_account_id',
    bank: "COALESCE(a.institution, '—')",
    card: 'f.card_id',
  }[group];
  return all<{ key: number | string | null; income: number; expense: number; count: number }>(db, `
    SELECT ${key} AS key,
      COALESCE(SUM(CASE WHEN f.kind='income' THEN f.amount END),0) AS income,
      COALESCE(SUM(CASE WHEN f.kind='expense' THEN f.amount END),0) AS expense,
      COUNT(*) AS count
    FROM v_flows f LEFT JOIN accounts a ON a.id = f.via_account_id
    WHERE f.household_id = ? AND ${w.sql} ${group === 'card' ? 'AND f.card_id IS NOT NULL' : ''}
    GROUP BY key ORDER BY expense DESC, income DESC`, hh, ...w.params);
}

/** Which accounts' balances belong to the current view. */
function viewAccounts(db: DB, hh: number, f: Partial<Filters>): number[] {
  if (f.accountId) return [f.accountId];
  if (f.personId) return all<{ id: number }>(db, 'SELECT id FROM accounts WHERE household_id = ? AND owner_person_id = ?', hh, f.personId).map((r) => r.id);
  return all<{ id: number }>(db, 'SELECT id FROM accounts WHERE household_id = ?', hh).map((r) => r.id);
}

function chartMonths(f: Filters): string[] {
  const span = monthsBetween(f.from, f.to);
  if (span.length >= 3) return span.slice(-36);
  return monthsBetween(addMonths(monthStart(f.to), -11, 1), f.to);
}

export function dashboard(db: DB, hh: number, f: Filters) {
  const today = todayISO();
  const ids = viewAccounts(db, hh, f);
  const balAsOf = f.to < today ? f.to : today;
  const balances = accountBalances(db, hh, balAsOf);
  const balancesNow = accountBalances(db, hh);
  const accounts = all<{ id: number; active: number }>(db, 'SELECT id, active FROM accounts WHERE household_id = ?', hh);
  const accountBalancesList = accounts.filter((a) => ids.includes(a.id)).map((a) => ({
    accountId: a.id, balance: balances.get(a.id)!.balance, projected: balancesNow.get(a.id)!.projected, active: !!a.active,
  }));
  const consolidated = accountBalancesList.reduce((s, a) => s + a.balance, 0);
  const projected = accountBalancesList.reduce((s, a) => s + a.projected, 0);

  const t = totals(db, hh, f);
  const pw = flowWhere(f);
  const pending = get<{ income: number; expense: number }>(db, `
    SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) AS income,
           COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) AS expense
    FROM v_flows f WHERE f.household_id = ? AND ${pw.sql.replace("f.status = 'confirmed'", "f.status = 'pending'")}`, hh, ...pw.params)!;

  const months = chartMonths(f);
  const series = monthlySeries(db, hh, { ...f, from: undefined, to: undefined }, months);
  const mb = monthlyBalances(db, hh, months).filter((r) => ids.includes(r.accountId));
  const evolution = series.map((s, i) => ({ ...s, balance: mb.reduce((sum, r) => sum + (r.values[i] ?? 0), 0) }));

  const prevFrom = addMonths(f.from, -1, 1);
  const prevTo = monthEnd(addMonths(f.from, -1, 1));
  const previous = monthsBetween(f.from, f.to).length === 1 ? totals(db, hh, { ...f, from: prevFrom, to: prevTo }) : null;

  const volume = all<{ account_id: number; count: number; total: number }>(db, `
    SELECT t.account_id, COUNT(*) AS count, SUM(t.amount) AS total FROM transactions t
    WHERE t.household_id = ? AND t.status = 'confirmed' AND t.date BETWEEN ? AND ?
    ${f.accountId ? 'AND t.account_id = ?' : ''} ${f.personId ? 'AND t.responsible_person_id = ?' : f.personId === 0 ? 'AND t.responsible_person_id IS NULL' : ''}
    GROUP BY t.account_id ORDER BY total DESC LIMIT 5`,
  ...[hh, f.from, f.to, f.accountId, f.personId || null].filter((x): x is string | number => x !== null));

  const upcoming = listInvoices(db, hh)
    .filter((i) => i.status !== 'paid' && i.status !== 'empty' && i.dueDate >= addMonths(today, -2))
    .slice(0, 6);

  return {
    filters: f,
    balance: { consolidated, projected, asOf: balAsOf, accounts: accountBalancesList },
    totals: t,
    pending,
    previous,
    byCategory: breakdown(db, hh, f, 'category').filter((r) => r.expense > 0),
    byPerson: breakdown(db, hh, f, 'person').filter((r) => r.expense > 0),
    byFunder: breakdown(db, hh, f, 'funder').filter((r) => r.expense > 0),
    evolution,
    upcomingInvoices: upcoming,
    topAccounts: volume.map((v) => ({ accountId: v.account_id, count: v.count, total: v.total })),
  };
}

// ---------- reports ----------

export function yearsOverview(db: DB, hh: number, f: Partial<Filters>) {
  const w = flowWhere({ ...f, from: undefined, to: undefined });
  const rows = all<{ year: string; income: number; expense: number }>(db, `
    SELECT substr(f.date,1,4) AS year,
      COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) AS income,
      COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) AS expense
    FROM v_flows f WHERE f.household_id = ? AND ${w.sql} GROUP BY year ORDER BY year`, hh, ...w.params);
  const transfers = all<{ year: string; total: number; count: number }>(db, `
    SELECT substr(date,1,4) AS year, SUM(amount) AS total, COUNT(*) AS count FROM transfers
    WHERE household_id = ? AND status = 'confirmed' GROUP BY year`, hh);
  const tby = new Map(transfers.map((t) => [t.year, t]));
  const years = new Set([...rows.map((r) => r.year), ...transfers.map((t) => t.year), todayISO().slice(0, 4)]);
  return [...years].sort().map((y) => {
    const r = rows.find((x) => x.year === y);
    const income = r?.income ?? 0, expense = r?.expense ?? 0;
    return { year: Number(y), income, expense, result: income - expense, transfers: tby.get(y)?.total ?? 0, transferCount: tby.get(y)?.count ?? 0 };
  });
}

export function annual(db: DB, hh: number, year: number, f: Partial<Filters>) {
  const months = (y: number) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
  const base = { ...f, from: undefined, to: undefined };
  const current = monthlySeries(db, hh, base, months(year));
  const previous = monthlySeries(db, hh, base, months(year - 1));
  const range = { ...base, from: `${year}-01-01`, to: `${year}-12-31` };
  const prevRange = { ...base, from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  const cats = breakdown(db, hh, range, 'category');
  const prevCats = new Map(breakdown(db, hh, prevRange, 'category').map((c) => [c.key, c]));
  return {
    year,
    months: current.map((c, i) => ({ ...c, prevIncome: previous[i].income, prevExpense: previous[i].expense })),
    totals: totals(db, hh, range),
    prevTotals: totals(db, hh, prevRange),
    categories: cats.map((c) => ({ ...c, prevIncome: prevCats.get(c.key)?.income ?? 0, prevExpense: prevCats.get(c.key)?.expense ?? 0 })),
  };
}

export function balanceEvolution(db: DB, hh: number, f: Filters) {
  const months = monthsBetween(f.from, f.to).slice(-60);
  const ids = viewAccounts(db, hh, f);
  const series = monthlyBalances(db, hh, months).filter((r) => ids.includes(r.accountId));
  return { months, accounts: series, total: months.map((_, i) => series.reduce((s, r) => s + (r.values[i] ?? 0), 0)) };
}

export function transferReport(db: DB, hh: number, f: Filters) {
  const w: string[] = ['t.household_id = ?', 't.date BETWEEN ? AND ?'];
  const p: (string | number)[] = [hh, f.from, f.to];
  if (f.accountId) { w.push('(t.from_account_id = ? OR t.to_account_id = ?)'); p.push(f.accountId, f.accountId); }
  if (f.personId) { w.push('(t.responsible_person_id = ? OR t.beneficiary_person_id = ?)'); p.push(f.personId, f.personId); }
  const items = all<Record<string, unknown>>(db, `
    SELECT t.*, fa.owner_person_id AS from_owner, ta.owner_person_id AS to_owner FROM transfers t
    JOIN accounts fa ON fa.id = t.from_account_id JOIN accounts ta ON ta.id = t.to_account_id
    WHERE ${w.join(' AND ')} ORDER BY t.date DESC, t.id DESC`, ...p).map((r) => ({
    id: r.id as number, purpose: r.purpose as string, fromAccountId: r.from_account_id as number, toAccountId: r.to_account_id as number,
    amount: r.amount as number, date: r.date as string, description: r.description as string, status: r.status as string,
    responsiblePersonId: r.responsible_person_id as number | null, beneficiaryPersonId: r.beneficiary_person_id as number | null,
    crossOwner: r.from_owner !== r.to_owner,
  }));
  const confirmed = items.filter((i) => i.status === 'confirmed');
  const byPurpose: Record<string, number> = {};
  for (const i of confirmed) byPurpose[i.purpose] = (byPurpose[i.purpose] ?? 0) + i.amount;
  return { items, byPurpose, total: confirmed.reduce((s, i) => s + i.amount, 0) };
}

export function cardReport(db: DB, hh: number, f: Filters) {
  const spending = breakdown(db, hh, f, 'card');
  const today = todayISO();
  const plans = all<Record<string, unknown>>(db, `
    SELECT p.id, p.card_id, p.description, p.total_amount, p.installments_count, p.purchase_date, p.responsible_person_id, p.category_id,
      SUM(CASE WHEN inv.due_date >= ? THEN i.amount ELSE 0 END) AS remaining,
      SUM(CASE WHEN inv.due_date >= ? THEN 1 ELSE 0 END) AS remaining_count
    FROM card_purchases p JOIN card_installments i ON i.purchase_id = p.id JOIN card_invoices inv ON inv.id = i.invoice_id
    WHERE p.household_id = ? AND p.status = 'confirmed' AND p.installments_count > 1 ${f.personId ? 'AND p.responsible_person_id = ?' : ''}
    GROUP BY p.id HAVING remaining > 0 ORDER BY p.purchase_date DESC`, today, today, hh, ...(f.personId ? [f.personId] : [])).map((r) => ({
    purchaseId: r.id as number, cardId: r.card_id as number, description: r.description as string, totalAmount: r.total_amount as number,
    installmentsCount: r.installments_count as number, purchaseDate: r.purchase_date as string, personId: r.responsible_person_id as number | null,
    remaining: r.remaining as number, remainingCount: r.remaining_count as number,
  }));
  const future = all<{ ym: string; total: number }>(db, `
    SELECT inv.reference_month AS ym, SUM(i.amount) AS total FROM card_installments i
    JOIN card_purchases p ON p.id = i.purchase_id JOIN card_invoices inv ON inv.id = i.invoice_id
    WHERE p.household_id = ? AND p.status = 'confirmed' AND inv.due_date >= ? ${f.personId ? 'AND p.responsible_person_id = ?' : ''}
    GROUP BY ym ORDER BY ym LIMIT 24`, hh, monthStart(today), ...(f.personId ? [f.personId] : []));
  const byPerson = all<{ key: number | null; expense: number }>(db, `
    SELECT f.person_id AS key, SUM(f.amount) AS expense FROM v_flows f
    WHERE f.household_id = ? AND f.status='confirmed' AND f.card_id IS NOT NULL AND f.date BETWEEN ? AND ? GROUP BY key ORDER BY expense DESC`, hh, f.from, f.to);
  return { spending, plans, future: future.map((x) => ({ month: x.ym, total: x.total })), byPerson };
}

export { monthKey };

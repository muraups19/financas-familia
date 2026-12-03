import { type DB, all } from '../db.ts';

/**
 * Signed effect of a ledger row on its account balance.
 * Balances = initial balance + confirmed rows only. Pending rows feed "projected" balances.
 */
export const SIGNED_AMOUNT_SQL = `CASE t.kind WHEN 'income' THEN t.amount WHEN 'transfer_in' THEN t.amount ELSE -t.amount END`;

export interface AccountBalance { accountId: number; balance: number; projected: number }

/** Balances of all accounts in the household as of a date (inclusive). */
export function accountBalances(db: DB, hh: number, asOf = '9999-12-31'): Map<number, AccountBalance> {
  const rows = all<{ id: number; initial_balance: number; confirmed: number; pending: number }>(db, `
    SELECT a.id, a.initial_balance,
      COALESCE(SUM(CASE WHEN t.status = 'confirmed' THEN ${SIGNED_AMOUNT_SQL} END), 0) AS confirmed,
      COALESCE(SUM(CASE WHEN t.status = 'pending' THEN ${SIGNED_AMOUNT_SQL} END), 0) AS pending
    FROM accounts a
    LEFT JOIN transactions t ON t.account_id = a.id AND t.date <= ?
    WHERE a.household_id = ?
    GROUP BY a.id`, asOf, hh);
  const out = new Map<number, AccountBalance>();
  for (const r of rows) {
    const bal = r.initial_balance + r.confirmed;
    out.set(r.id, { accountId: r.id, balance: bal, projected: bal + r.pending });
  }
  return out;
}

/**
 * Month-end balances for each account over a list of months (YYYY-MM).
 * Accounts that did not exist yet (initial date after month end) report null.
 */
export function monthlyBalances(db: DB, hh: number, months: string[]): { accountId: number; values: (number | null)[] }[] {
  if (!months.length) return [];
  const accounts = all<{ id: number; initial_balance: number; initial_balance_date: string }>(db,
    'SELECT id, initial_balance, initial_balance_date FROM accounts WHERE household_id = ?', hh);
  const deltas = all<{ account_id: number; ym: string; delta: number }>(db, `
    SELECT t.account_id, substr(t.date, 1, 7) AS ym, SUM(${SIGNED_AMOUNT_SQL}) AS delta
    FROM transactions t WHERE t.household_id = ? AND t.status = 'confirmed'
    GROUP BY t.account_id, ym ORDER BY ym`, hh);
  const byAcc = new Map<number, { ym: string; delta: number }[]>();
  for (const d of deltas) {
    if (!byAcc.has(d.account_id)) byAcc.set(d.account_id, []);
    byAcc.get(d.account_id)!.push(d);
  }
  return accounts.map((a) => {
    const ds = byAcc.get(a.id) ?? [];
    let i = 0;
    let running = a.initial_balance;
    // apply deltas before the first month
    while (i < ds.length && ds[i].ym < months[0]) running += ds[i++].delta;
    const values = months.map((m) => {
      while (i < ds.length && ds[i].ym <= m) running += ds[i++].delta;
      return a.initial_balance_date.slice(0, 7) > m ? null : running;
    });
    return { accountId: a.id, values };
  });
}

import { type DB, get, NotFoundError, BusinessError } from '../db.ts';

type ScopedTable = 'people' | 'accounts' | 'categories' | 'credit_cards' | 'transfers' | 'transactions' | 'card_purchases' | 'settlement_adjustments';

/** Loads a row and guarantees it belongs to the caller's household. */
export function owned<T = Record<string, unknown>>(db: DB, table: ScopedTable, id: number, hh: number, label: string): T {
  const row = get<T>(db, `SELECT * FROM ${table} WHERE id = ? AND household_id = ?`, id, hh);
  if (!row) throw new NotFoundError(label);
  return row;
}

export function optionalPerson(db: DB, hh: number, id: number | null): void {
  if (id !== null) owned(db, 'people', id, hh, 'Pessoa');
}

/** Converts FK-restrict errors into a friendly business error. */
export function guardDelete<T>(fn: () => T, msg: string): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof Error && /FOREIGN KEY/i.test(e.message)) throw new BusinessError(msg);
    throw e;
  }
}

export function assertDateNotBeforeAccount(db: DB, accountId: number, date: string): void {
  const acc = get<{ initial_balance_date: string; name: string }>(db, 'SELECT initial_balance_date, name FROM accounts WHERE id = ?', accountId);
  if (acc && date < acc.initial_balance_date) {
    const [y, m, d] = acc.initial_balance_date.split('-');
    throw new BusinessError(`A data é anterior à data do saldo inicial da conta "${acc.name}" (${d}/${m}/${y}).`);
  }
}

export const bool = (v: unknown): boolean => v === 1 || v === true;

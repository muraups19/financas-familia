import { type DB, all, get, run, tx, BusinessError } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { TX_STATUSES, type TxStatus } from '../../shared/constants.ts';
import { owned, optionalPerson, assertDateNotBeforeAccount } from './common.ts';
import { assertActiveAccount } from './accounts.ts';
import { assertCategory } from './categories.ts';
import { parseRecurrence, occurrenceDates, occurrenceStatus, createSeries, SCOPES, type Scope } from './recurrence.ts';

type Kind = 'income' | 'expense';

function parse(db: DB, hh: number, input: unknown, cur?: Record<string, unknown>) {
  const v = new V(input);
  const d = {
    kind: (cur?.kind as Kind) ?? v.enumOf('kind', ['income', 'expense'] as const, { required: true }),
    accountId: v.id('accountId', { required: true }),
    amount: v.cents('amount', { required: true, positive: true }),
    date: v.date('date', { required: true }),
    description: v.string('description', { required: true, max: 120 }),
    categoryId: v.id('categoryId'),
    responsiblePersonId: v.id('responsiblePersonId'),
    notes: v.string('notes', { max: 500 }),
    status: v.enumOf('status', TX_STATUSES, { fallback: 'confirmed' })! as TxStatus,
  };
  v.done();
  if (!cur || cur.account_id !== d.accountId) assertActiveAccount(db, hh, d.accountId!);
  else owned(db, 'accounts', d.accountId!, hh, 'Conta');
  assertCategory(db, hh, d.categoryId, d.kind!);
  optionalPerson(db, hh, d.responsiblePersonId);
  assertDateNotBeforeAccount(db, d.accountId!, d.date!);
  return d as typeof d & { kind: Kind; accountId: number; amount: number; date: string; description: string };
}

export function createTransaction(db: DB, hh: number, input: unknown): number[] {
  const d = parse(db, hh, input);
  const rec = parseRecurrence((input as Record<string, unknown>)?.recurrence);
  return tx(db, () => {
    const seriesId = rec ? createSeries(db, hh, rec) : null;
    const dates = rec ? occurrenceDates(d.date, rec) : [d.date];
    return dates.map((date, i) => run(db, `INSERT INTO transactions
      (household_id, kind, account_id, amount, date, description, category_id, responsible_person_id, notes, status, series_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    hh, d.kind, d.accountId, d.amount, date, d.description, d.categoryId, d.responsiblePersonId, d.notes,
    occurrenceStatus(d.status, date, i), seriesId).lastInsertRowid);
  });
}

function loadEditable(db: DB, hh: number, id: number): Record<string, unknown> {
  const cur = owned(db, 'transactions', id, hh, 'Lançamento');
  if (cur.transfer_id) throw new BusinessError('Este lançamento faz parte de uma transferência. Edite a transferência.');
  if (cur.kind === 'card_payment') throw new BusinessError('Este lançamento é um pagamento de fatura. Gerencie-o pela fatura do cartão.');
  return cur;
}

function scopeOf(input: unknown): Scope {
  const v = new V(input);
  const s = v.enumOf('scope', SCOPES, { fallback: 'one' })!;
  v.done();
  return s;
}

/** Edits one occurrence, or this and the following occurrences of its series (dates are kept). */
export function updateTransaction(db: DB, hh: number, id: number, input: unknown): void {
  const cur = loadEditable(db, hh, id);
  const d = parse(db, hh, input, cur);
  const scope = scopeOf(input);
  tx(db, () => {
    run(db, `UPDATE transactions SET account_id=?, amount=?, date=?, description=?, category_id=?, responsible_person_id=?, notes=?, status=?, updated_at=datetime('now') WHERE id=?`,
      d.accountId, d.amount, d.date, d.description, d.categoryId, d.responsiblePersonId, d.notes, d.status, id);
    if (scope === 'future' && cur.series_id) {
      const later = all<{ id: number; date: string }>(db, 'SELECT id, date FROM transactions WHERE series_id = ? AND date > ? AND id <> ?', cur.series_id as number, cur.date as string, id);
      for (const o of later) {
        assertDateNotBeforeAccount(db, d.accountId, o.date);
        run(db, `UPDATE transactions SET account_id=?, amount=?, description=?, category_id=?, responsible_person_id=?, notes=?, updated_at=datetime('now') WHERE id=?`,
          d.accountId, d.amount, d.description, d.categoryId, d.responsiblePersonId, d.notes, o.id);
      }
    }
  });
}

export function setTransactionStatus(db: DB, hh: number, id: number, input: unknown): void {
  loadEditable(db, hh, id);
  const v = new V(input);
  const status = v.enumOf('status', TX_STATUSES, { required: true });
  v.done();
  run(db, `UPDATE transactions SET status=?, updated_at=datetime('now') WHERE id=?`, status, id);
}

export function deleteTransaction(db: DB, hh: number, id: number, scope: Scope = 'one'): number {
  const cur = loadEditable(db, hh, id);
  return tx(db, () => {
    if (scope === 'future' && cur.series_id) {
      return run(db, 'DELETE FROM transactions WHERE series_id = ? AND date >= ? AND transfer_id IS NULL', cur.series_id as number, cur.date as string).changes;
    }
    return run(db, 'DELETE FROM transactions WHERE id = ?', id).changes;
  });
}

export interface TxFilters {
  from?: string | null; to?: string | null; accountId?: number | null; personId?: number | null; categoryId?: number | null;
  kind?: string | null; status?: string | null; q?: string | null; limit?: number; offset?: number;
}

/**
 * Unified movement list: bank rows (income, expense, transfers legs, card payments)
 * plus credit card purchases. Each row exposes who spent (responsible), which account/card was
 * used and who owns it (the funder).
 */
export function listMovements(db: DB, hh: number, f: TxFilters) {
  const where: string[] = ['m.household_id = ?'];
  const params: (string | number)[] = [hh];
  if (f.from) { where.push('m.date >= ?'); params.push(f.from); }
  if (f.to) { where.push('m.date <= ?'); params.push(f.to); }
  if (f.accountId) { where.push('(m.account_id = ? OR m.counter_account_id = ?)'); params.push(f.accountId, f.accountId); }
  if (f.personId === 0) where.push('m.person_id IS NULL');
  else if (f.personId) { where.push('m.person_id = ?'); params.push(f.personId); }
  if (f.categoryId) { where.push('m.category_id = ?'); params.push(f.categoryId); }
  if (f.kind) {
    if (f.kind === 'transfer') where.push("m.kind = 'transfer'");
    else { where.push('m.kind = ?'); params.push(f.kind); }
  }
  if (f.status) { where.push('m.status = ?'); params.push(f.status); }
  if (f.q) { where.push('(m.description LIKE ? OR m.notes LIKE ?)'); params.push(`%${f.q}%`, `%${f.q}%`); }
  const sql = `
    WITH m AS (
      SELECT t.household_id, 'tx' AS source, t.id, t.kind, t.account_id, NULL AS counter_account_id, NULL AS card_id,
             t.amount, t.date, t.description, t.category_id, t.responsible_person_id AS person_id, NULL AS beneficiary_person_id,
             t.notes, t.status, t.series_id, t.invoice_id, NULL AS transfer_id, NULL AS purpose, NULL AS installments
        FROM transactions t WHERE t.transfer_id IS NULL
      UNION ALL
      SELECT tr.household_id, 'transfer', tr.id, 'transfer', tr.from_account_id, tr.to_account_id, NULL,
             tr.amount, tr.date, tr.description, NULL, tr.responsible_person_id, tr.beneficiary_person_id,
             tr.notes, tr.status, tr.series_id, NULL, tr.id, tr.purpose, NULL
        FROM transfers tr
      UNION ALL
      SELECT p.household_id, 'purchase', p.id, 'card_purchase', c.account_id, NULL, p.card_id,
             p.total_amount, p.purchase_date, p.description, p.category_id, p.responsible_person_id, NULL,
             p.notes, p.status, NULL, NULL, NULL, NULL, p.installments_count
        FROM card_purchases p JOIN credit_cards c ON c.id = p.card_id
    )
    SELECT m.*, a.owner_person_id AS account_owner_id, c2.owner_person_id AS card_owner_id
      FROM m LEFT JOIN accounts a ON a.id = m.account_id LEFT JOIN credit_cards c2 ON c2.id = m.card_id
     WHERE ${where.join(' AND ')}
     ORDER BY m.date DESC, m.source, m.id DESC
     LIMIT ? OFFSET ?`;
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 1000);
  const rows = all<Record<string, unknown>>(db, sql, ...params, limit + 1, f.offset ?? 0);
  const totals = get<{ income: number; expense: number }>(db, `
    SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) AS income,
           COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) AS expense
    FROM v_flows m WHERE m.status = 'confirmed' AND m.household_id = ?
      ${f.from ? 'AND m.date >= ?' : ''} ${f.to ? 'AND m.date <= ?' : ''}
      ${f.accountId ? 'AND m.via_account_id = ?' : ''}
      ${f.personId === 0 ? 'AND m.person_id IS NULL' : f.personId ? 'AND m.person_id = ?' : ''}
      ${f.categoryId ? 'AND m.category_id = ?' : ''}`,
  ...[hh, f.from, f.to, f.accountId, f.personId || null, f.categoryId].filter((x): x is string | number => x !== null && x !== undefined && x !== ''));
  return {
    items: rows.slice(0, limit).map((r) => ({
      source: r.source as 'tx' | 'transfer' | 'purchase', id: r.id as number, kind: r.kind as string,
      accountId: r.account_id as number | null, counterAccountId: r.counter_account_id as number | null, cardId: r.card_id as number | null,
      amount: r.amount as number, date: r.date as string, description: r.description as string,
      categoryId: r.category_id as number | null, personId: r.person_id as number | null,
      beneficiaryPersonId: r.beneficiary_person_id as number | null,
      funderPersonId: (r.card_id ? r.card_owner_id : r.account_owner_id) as number | null,
      notes: r.notes as string | null, status: r.status as string, seriesId: r.series_id as number | null,
      invoiceId: r.invoice_id as number | null, purpose: r.purpose as string | null, installments: r.installments as number | null,
    })),
    hasMore: rows.length > limit,
    totals: totals ?? { income: 0, expense: 0 },
  };
}

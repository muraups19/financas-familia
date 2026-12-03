import { type DB, run, tx, BusinessError } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { TX_STATUSES, TRANSFER_PURPOSES, type TransferPurpose } from '../../shared/constants.ts';
import { owned, optionalPerson, assertDateNotBeforeAccount } from './common.ts';
import { assertActiveAccount } from './accounts.ts';
import { parseRecurrence, occurrenceDates, occurrenceStatus, createSeries, type Scope } from './recurrence.ts';
import { all } from '../db.ts';

/**
 * A transfer is one business record that owns exactly two ledger legs:
 * transfer_out on the source account and transfer_in on the destination.
 * Legs are only ever written through this module, inside a DB transaction,
 * so they can never diverge. Transfers never count as income or expense.
 */
function parse(db: DB, hh: number, input: unknown, cur?: Record<string, unknown>) {
  const v = new V(input);
  const d = {
    fromAccountId: v.id('fromAccountId', { required: true })!,
    toAccountId: v.id('toAccountId', { required: true })!,
    amount: v.cents('amount', { required: true, positive: true })!,
    date: v.date('date', { required: true })!,
    description: v.string('description', { max: 120 }),
    purpose: v.enumOf('purpose', TRANSFER_PURPOSES, { fallback: 'general' })! as TransferPurpose,
    responsiblePersonId: v.id('responsiblePersonId'),
    beneficiaryPersonId: v.id('beneficiaryPersonId'),
    notes: v.string('notes', { max: 500 }),
    status: v.enumOf('status', TX_STATUSES, { fallback: 'confirmed' })!,
  };
  if (d.fromAccountId && d.fromAccountId === d.toAccountId) v.fail('toAccountId', 'Escolha contas diferentes');
  v.done();
  for (const [key, id] of [['from_account_id', d.fromAccountId], ['to_account_id', d.toAccountId]] as const) {
    if (!cur || cur[key] !== id) assertActiveAccount(db, hh, id);
    else owned(db, 'accounts', id, hh, 'Conta');
    assertDateNotBeforeAccount(db, id, d.date);
  }
  optionalPerson(db, hh, d.responsiblePersonId);
  optionalPerson(db, hh, d.beneficiaryPersonId);
  if (d.purpose === 'expense_coverage' && !d.beneficiaryPersonId) {
    throw new BusinessError('Informe de quem são as despesas cobertas por esta transferência.');
  }
  if (d.purpose === 'reimbursement' && (!d.beneficiaryPersonId || !d.responsiblePersonId)) {
    throw new BusinessError('Um reembolso precisa de quem paga (responsável) e de quem recebe (beneficiário).');
  }
  if (d.beneficiaryPersonId && d.beneficiaryPersonId === d.responsiblePersonId && d.purpose !== 'internal' && d.purpose !== 'general') {
    throw new BusinessError('Responsável e beneficiário devem ser pessoas diferentes.');
  }
  if (!d.description) d.description = 'Transferência';
  return d as typeof d & { description: string };
}

type Parsed = ReturnType<typeof parse>;

function writeLegs(db: DB, hh: number, transferId: number, d: Parsed, date: string, status: string, seriesId: number | null): void {
  run(db, 'DELETE FROM transactions WHERE transfer_id = ?', transferId);
  for (const [kind, acc] of [['transfer_out', d.fromAccountId], ['transfer_in', d.toAccountId]] as const) {
    run(db, `INSERT INTO transactions (household_id, kind, account_id, amount, date, description, responsible_person_id, notes, status, transfer_id, series_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, hh, kind, acc, d.amount, date, d.description, d.responsiblePersonId, d.notes, status, transferId, seriesId);
  }
}

export function createTransfer(db: DB, hh: number, input: unknown): number[] {
  const d = parse(db, hh, input);
  const rec = parseRecurrence((input as Record<string, unknown>)?.recurrence);
  return tx(db, () => {
    const seriesId = rec ? createSeries(db, hh, rec) : null;
    const dates = rec ? occurrenceDates(d.date, rec) : [d.date];
    return dates.map((date, i) => {
      const status = occurrenceStatus(d.status, date, i);
      const id = run(db, `INSERT INTO transfers (household_id, purpose, from_account_id, to_account_id, amount, date, description, responsible_person_id, beneficiary_person_id, notes, status, series_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, hh, d.purpose, d.fromAccountId, d.toAccountId, d.amount, date, d.description,
      d.responsiblePersonId, d.beneficiaryPersonId, d.notes, status, seriesId).lastInsertRowid;
      writeLegs(db, hh, id, d, date, status, seriesId);
      return id;
    });
  });
}

export function updateTransfer(db: DB, hh: number, id: number, input: unknown): void {
  const cur = owned(db, 'transfers', id, hh, 'Transferência');
  const d = parse(db, hh, input, cur);
  const scope = new V(input).enumOf('scope', ['one', 'future'] as const, { fallback: 'one' });
  tx(db, () => {
    const targets = scope === 'future' && cur.series_id
      ? all<{ id: number; date: string; status: string }>(db, 'SELECT id, date, status FROM transfers WHERE series_id = ? AND date >= ?', cur.series_id as number, cur.date as string)
      : [{ id, date: cur.date as string, status: cur.status as string }];
    for (const t of targets) {
      const isSelf = t.id === id;
      const date = isSelf ? d.date : t.date;
      const status = isSelf ? d.status : t.status;
      if (!isSelf) { assertDateNotBeforeAccount(db, d.fromAccountId, date); assertDateNotBeforeAccount(db, d.toAccountId, date); }
      run(db, `UPDATE transfers SET purpose=?, from_account_id=?, to_account_id=?, amount=?, date=?, description=?, responsible_person_id=?, beneficiary_person_id=?, notes=?, status=?, updated_at=datetime('now') WHERE id=?`,
        d.purpose, d.fromAccountId, d.toAccountId, d.amount, date, d.description, d.responsiblePersonId, d.beneficiaryPersonId, d.notes, status, t.id);
      writeLegs(db, hh, t.id, d, date, status, (cur.series_id as number) ?? null);
    }
  });
}

export function setTransferStatus(db: DB, hh: number, id: number, input: unknown): void {
  owned(db, 'transfers', id, hh, 'Transferência');
  const v = new V(input);
  const status = v.enumOf('status', TX_STATUSES, { required: true });
  v.done();
  tx(db, () => {
    run(db, `UPDATE transfers SET status=?, updated_at=datetime('now') WHERE id=?`, status, id);
    run(db, `UPDATE transactions SET status=?, updated_at=datetime('now') WHERE transfer_id=?`, status, id);
  });
}

export function deleteTransfer(db: DB, hh: number, id: number, scope: Scope = 'one'): number {
  const cur = owned(db, 'transfers', id, hh, 'Transferência');
  return tx(db, () => {
    // legs are removed by ON DELETE CASCADE
    if (scope === 'future' && cur.series_id) {
      return run(db, 'DELETE FROM transfers WHERE series_id = ? AND date >= ?', cur.series_id as number, cur.date as string).changes;
    }
    return run(db, 'DELETE FROM transfers WHERE id = ?', id).changes;
  });
}

export function getTransfer(db: DB, hh: number, id: number) {
  const t = owned(db, 'transfers', id, hh, 'Transferência');
  return {
    id, purpose: t.purpose, fromAccountId: t.from_account_id, toAccountId: t.to_account_id, amount: t.amount, date: t.date,
    description: t.description, responsiblePersonId: t.responsible_person_id, beneficiaryPersonId: t.beneficiary_person_id,
    notes: t.notes, status: t.status, seriesId: t.series_id,
  };
}

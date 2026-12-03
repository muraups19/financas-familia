import { type DB, all, get, run, tx, BusinessError } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { MAX_INSTALLMENTS } from '../../shared/constants.ts';
import { splitInstallments } from '../../shared/money.ts';
import { installmentInvoices, invoiceForPurchase, invoiceStatus, type InvoicePeriod, type InvoiceStatus } from '../../shared/billing.ts';
import { todayISO } from '../../shared/dates.ts';
import { owned, optionalPerson, guardDelete, bool, assertDateNotBeforeAccount } from './common.ts';
import { assertActiveAccount } from './accounts.ts';
import { assertCategory } from './categories.ts';

/*
 * Accounting rule (no double counting):
 *  - A card purchase is an EXPENSE, recognised per installment on its invoice due date (see v_flows).
 *  - Paying an invoice creates a `card_payment` row on a bank account: it reduces the account balance
 *    but is NOT an expense (the expense was already recognised by the installments).
 */

interface CardRow { id: number; name: string; institution: string; owner_person_id: number | null; default_user_person_id: number | null; account_id: number; credit_limit: number; closing_day: number; due_day: number; color: string; active: number }

function parseCard(db: DB, hh: number, input: unknown, cur?: CardRow) {
  const v = new V(input);
  const d = {
    name: v.string('name', { required: true, max: 60 }),
    institution: v.string('institution', { required: true, max: 60 }),
    ownerPersonId: v.id('ownerPersonId'),
    defaultUserPersonId: v.id('defaultUserPersonId'),
    accountId: v.id('accountId', { required: true }),
    creditLimit: v.cents('creditLimit', { required: true }),
    closingDay: v.int('closingDay', { required: true, min: 1, max: 31 }),
    dueDay: v.int('dueDay', { required: true, min: 1, max: 31 }),
    color: v.color('color', cur?.color ?? '#111827'),
    active: v.bool('active', cur ? bool(cur.active) : true),
  };
  if (d.closingDay && d.dueDay && d.closingDay === d.dueDay) v.fail('dueDay', 'O vencimento deve ser diferente do fechamento');
  v.done();
  if (!cur || cur.account_id !== d.accountId) assertActiveAccount(db, hh, d.accountId!);
  optionalPerson(db, hh, d.ownerPersonId);
  optionalPerson(db, hh, d.defaultUserPersonId);
  return d;
}

export function createCard(db: DB, hh: number, input: unknown): number {
  const d = parseCard(db, hh, input);
  return run(db, `INSERT INTO credit_cards (household_id, name, institution, owner_person_id, default_user_person_id, account_id, credit_limit, closing_day, due_day, color, active)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, hh, d.name, d.institution, d.ownerPersonId, d.defaultUserPersonId, d.accountId, d.creditLimit, d.closingDay, d.dueDay, d.color, d.active ? 1 : 0).lastInsertRowid;
}

export function updateCard(db: DB, hh: number, id: number, input: unknown): void {
  const cur = owned<CardRow>(db, 'credit_cards', id, hh, 'Cartão');
  const d = parseCard(db, hh, input, cur);
  run(db, `UPDATE credit_cards SET name=?, institution=?, owner_person_id=?, default_user_person_id=?, account_id=?, credit_limit=?, closing_day=?, due_day=?, color=?, active=? WHERE id=?`,
    d.name, d.institution, d.ownerPersonId, d.defaultUserPersonId, d.accountId, d.creditLimit, d.closingDay, d.dueDay, d.color, d.active ? 1 : 0, id);
}

export function deleteCard(db: DB, hh: number, id: number): void {
  owned(db, 'credit_cards', id, hh, 'Cartão');
  tx(db, () => {
    run(db, 'DELETE FROM card_invoices WHERE card_id = ? AND id NOT IN (SELECT invoice_id FROM card_installments) AND id NOT IN (SELECT invoice_id FROM transactions WHERE invoice_id IS NOT NULL)', id);
    guardDelete(() => run(db, 'DELETE FROM credit_cards WHERE id = ?', id), 'Este cartão possui compras registradas. Desative-o para preservar o histórico.');
  });
}

function cardUsage(db: DB, cardId: number): { used: number } {
  const r = get<{ installments: number; payments: number }>(db, `
    SELECT
      (SELECT COALESCE(SUM(i.amount),0) FROM card_installments i JOIN card_purchases p ON p.id = i.purchase_id WHERE p.card_id = ? AND p.status = 'confirmed') AS installments,
      (SELECT COALESCE(SUM(t.amount),0) FROM transactions t JOIN card_invoices inv ON inv.id = t.invoice_id WHERE inv.card_id = ? AND t.status = 'confirmed') AS payments`, cardId, cardId)!;
  return { used: Math.max(0, r.installments - r.payments) };
}

export function listCards(db: DB, hh: number) {
  const today = todayISO();
  return all<CardRow>(db, 'SELECT * FROM credit_cards WHERE household_id = ? ORDER BY active DESC, name', hh).map((c) => {
    const { used } = cardUsage(db, c.id);
    const current = invoiceForPurchase({ closingDay: c.closing_day, dueDay: c.due_day }, today);
    const curInv = listInvoices(db, hh, c.id).find((i) => i.referenceMonth === current.referenceMonth);
    return {
      id: c.id, name: c.name, institution: c.institution, ownerPersonId: c.owner_person_id, defaultUserPersonId: c.default_user_person_id,
      accountId: c.account_id, creditLimit: c.credit_limit, closingDay: c.closing_day, dueDay: c.due_day, color: c.color, active: bool(c.active),
      usedLimit: used, availableLimit: c.credit_limit - used,
      currentInvoice: curInv ?? { ...current, id: null, total: 0, paid: 0, status: 'empty' as InvoiceStatus, cardId: c.id, remaining: 0 },
    };
  });
}

function ensureInvoice(db: DB, cardId: number, p: InvoicePeriod): number {
  const ex = get<{ id: number }>(db, 'SELECT id FROM card_invoices WHERE card_id = ? AND reference_month = ?', cardId, p.referenceMonth);
  if (ex) return ex.id;
  return run(db, 'INSERT INTO card_invoices (card_id, reference_month, closing_date, due_date) VALUES (?,?,?,?)', cardId, p.referenceMonth, p.closingDate, p.dueDate).lastInsertRowid;
}

export interface Invoice { id: number | null; cardId: number; referenceMonth: string; closingDate: string; dueDate: string; total: number; paid: number; remaining: number; status: InvoiceStatus }

export function listInvoices(db: DB, hh: number, cardId?: number): Invoice[] {
  const today = todayISO();
  return all<Record<string, number | string>>(db, `
    SELECT inv.*,
      (SELECT COALESCE(SUM(i.amount),0) FROM card_installments i JOIN card_purchases p ON p.id = i.purchase_id WHERE i.invoice_id = inv.id AND p.status = 'confirmed') AS total,
      (SELECT COALESCE(SUM(t.amount),0) FROM transactions t WHERE t.invoice_id = inv.id AND t.status = 'confirmed') AS paid
    FROM card_invoices inv JOIN credit_cards c ON c.id = inv.card_id
    WHERE c.household_id = ? ${cardId ? 'AND c.id = ?' : ''}
    ORDER BY inv.due_date`, ...(cardId ? [hh, cardId] : [hh])).map((r) => {
    const inv = { closingDate: r.closing_date as string, dueDate: r.due_date as string, total: r.total as number, paid: r.paid as number };
    return {
      id: r.id as number, cardId: r.card_id as number, referenceMonth: r.reference_month as string, ...inv,
      remaining: Math.max(0, inv.total - inv.paid), status: invoiceStatus(inv, today),
    };
  });
}

function invoiceOwned(db: DB, hh: number, invoiceId: number) {
  const inv = get<{ id: number; card_id: number; account_id: number; due_date: string }>(db, `
    SELECT inv.id, inv.card_id, c.account_id, inv.due_date FROM card_invoices inv JOIN credit_cards c ON c.id = inv.card_id
    WHERE inv.id = ? AND c.household_id = ?`, invoiceId, hh);
  if (!inv) throw new BusinessError('Fatura não encontrada');
  return inv;
}

export function getInvoiceDetail(db: DB, hh: number, invoiceId: number) {
  const inv = invoiceOwned(db, hh, invoiceId);
  const summary = listInvoices(db, hh, inv.card_id).find((i) => i.id === invoiceId)!;
  const items = all<Record<string, unknown>>(db, `
    SELECT i.id, i.number, i.amount, p.id AS purchase_id, p.description, p.purchase_date, p.installments_count, p.total_amount,
           p.category_id, p.responsible_person_id, p.status
    FROM card_installments i JOIN card_purchases p ON p.id = i.purchase_id
    WHERE i.invoice_id = ? ORDER BY p.purchase_date, p.id`, invoiceId).map((r) => ({
    id: r.id, number: r.number, amount: r.amount, purchaseId: r.purchase_id, description: r.description, purchaseDate: r.purchase_date,
    installmentsCount: r.installments_count, totalAmount: r.total_amount, categoryId: r.category_id, personId: r.responsible_person_id, status: r.status,
  }));
  const payments = all<Record<string, unknown>>(db, `SELECT id, account_id, amount, date, status, responsible_person_id, notes FROM transactions WHERE invoice_id = ? ORDER BY date`, invoiceId)
    .map((r) => ({ id: r.id, accountId: r.account_id, amount: r.amount, date: r.date, status: r.status, personId: r.responsible_person_id, notes: r.notes }));
  return { ...summary, items, payments };
}

// ---------- purchases ----------

function parsePurchase(db: DB, hh: number, input: unknown) {
  const v = new V(input);
  const d = {
    cardId: v.id('cardId', { required: true })!,
    description: v.string('description', { required: true, max: 120 })!,
    totalAmount: v.cents('totalAmount', { required: true, positive: true })!,
    installmentsCount: v.int('installmentsCount', { fallback: 1, min: 1, max: MAX_INSTALLMENTS })!,
    purchaseDate: v.date('purchaseDate', { required: true })!,
    categoryId: v.id('categoryId'),
    responsiblePersonId: v.id('responsiblePersonId'),
    notes: v.string('notes', { max: 500 }),
  };
  if (d.totalAmount && d.installmentsCount && d.totalAmount < d.installmentsCount) v.fail('totalAmount', 'Valor insuficiente para o número de parcelas');
  v.done();
  const card = owned<CardRow>(db, 'credit_cards', d.cardId, hh, 'Cartão');
  assertCategory(db, hh, d.categoryId, 'expense');
  optionalPerson(db, hh, d.responsiblePersonId);
  return { d, card };
}

function paidInstallments(db: DB, purchaseId: number): number {
  return get<{ n: number }>(db, `
    SELECT COUNT(*) AS n FROM card_installments i WHERE i.purchase_id = ?
      AND EXISTS (SELECT 1 FROM transactions t WHERE t.invoice_id = i.invoice_id AND t.status = 'confirmed')`, purchaseId)!.n;
}

function writeInstallments(db: DB, purchaseId: number, card: CardRow, d: ReturnType<typeof parsePurchase>['d']): void {
  run(db, 'DELETE FROM card_installments WHERE purchase_id = ?', purchaseId);
  const periods = installmentInvoices({ closingDay: card.closing_day, dueDay: card.due_day }, d.purchaseDate, d.installmentsCount);
  const amounts = splitInstallments(d.totalAmount, d.installmentsCount);
  periods.forEach((p, k) => {
    const invoiceId = ensureInvoice(db, card.id, p);
    run(db, 'INSERT INTO card_installments (purchase_id, invoice_id, number, amount) VALUES (?,?,?,?)', purchaseId, invoiceId, k + 1, amounts[k]);
  });
}

export function createPurchase(db: DB, hh: number, input: unknown): number {
  const { d, card } = parsePurchase(db, hh, input);
  if (!card.active) throw new BusinessError('Este cartão está inativo.');
  return tx(db, () => {
    const id = run(db, `INSERT INTO card_purchases (household_id, card_id, description, total_amount, installments_count, purchase_date, category_id, responsible_person_id, notes)
      VALUES (?,?,?,?,?,?,?,?,?)`, hh, card.id, d.description, d.totalAmount, d.installmentsCount, d.purchaseDate, d.categoryId, d.responsiblePersonId, d.notes).lastInsertRowid;
    writeInstallments(db, id, card, d);
    return id;
  });
}

export function updatePurchase(db: DB, hh: number, id: number, input: unknown): void {
  const cur = owned<Record<string, unknown>>(db, 'card_purchases', id, hh, 'Compra');
  const { d, card } = parsePurchase(db, hh, input);
  const financialChange = cur.card_id !== d.cardId || cur.total_amount !== d.totalAmount || cur.installments_count !== d.installmentsCount || cur.purchase_date !== d.purchaseDate;
  tx(db, () => {
    if (financialChange && paidInstallments(db, id) > 0) {
      throw new BusinessError('Esta compra tem parcelas em faturas já pagas. Só é possível alterar descrição, categoria, responsável e observações.');
    }
    run(db, `UPDATE card_purchases SET card_id=?, description=?, total_amount=?, installments_count=?, purchase_date=?, category_id=?, responsible_person_id=?, notes=?, updated_at=datetime('now') WHERE id=?`,
      d.cardId, d.description, d.totalAmount, d.installmentsCount, d.purchaseDate, d.categoryId, d.responsiblePersonId, d.notes, id);
    if (financialChange) writeInstallments(db, id, card, d);
  });
}

export function setPurchaseStatus(db: DB, hh: number, id: number, input: unknown): void {
  owned(db, 'card_purchases', id, hh, 'Compra');
  const v = new V(input);
  const status = v.enumOf('status', ['confirmed', 'cancelled'] as const, { required: true });
  v.done();
  tx(db, () => {
    if (status === 'cancelled' && paidInstallments(db, id) > 0) {
      throw new BusinessError('Esta compra tem parcelas em faturas já pagas e não pode ser cancelada. Registre o estorno como receita.');
    }
    run(db, `UPDATE card_purchases SET status=?, updated_at=datetime('now') WHERE id=?`, status, id);
  });
}

export function deletePurchase(db: DB, hh: number, id: number): void {
  owned(db, 'card_purchases', id, hh, 'Compra');
  tx(db, () => {
    if (paidInstallments(db, id) > 0) throw new BusinessError('Esta compra tem parcelas em faturas já pagas e não pode ser excluída.');
    run(db, 'DELETE FROM card_purchases WHERE id = ?', id);
  });
}

export function getPurchase(db: DB, hh: number, id: number) {
  const p = owned<Record<string, unknown>>(db, 'card_purchases', id, hh, 'Compra');
  const installments = all<Record<string, unknown>>(db, `
    SELECT i.number, i.amount, inv.reference_month, inv.due_date, inv.id AS invoice_id FROM card_installments i
    JOIN card_invoices inv ON inv.id = i.invoice_id WHERE i.purchase_id = ? ORDER BY i.number`, id);
  return {
    id, cardId: p.card_id, description: p.description, totalAmount: p.total_amount, installmentsCount: p.installments_count,
    purchaseDate: p.purchase_date, categoryId: p.category_id, responsiblePersonId: p.responsible_person_id, notes: p.notes, status: p.status,
    installments: installments.map((i) => ({ number: i.number, amount: i.amount, referenceMonth: i.reference_month, dueDate: i.due_date, invoiceId: i.invoice_id })),
  };
}

// ---------- payments ----------

export function payInvoice(db: DB, hh: number, invoiceId: number, input: unknown): number {
  const inv = invoiceOwned(db, hh, invoiceId);
  const v = new V(input);
  const accountId = v.id('accountId') ?? inv.account_id;
  const amount = v.cents('amount', { positive: true });
  const date = v.date('date', { required: true })!;
  const personId = v.id('responsiblePersonId');
  const notes = v.string('notes', { max: 500 });
  v.done();
  assertActiveAccount(db, hh, accountId);
  optionalPerson(db, hh, personId);
  assertDateNotBeforeAccount(db, accountId, date);
  return tx(db, () => {
    const summary = listInvoices(db, hh, inv.card_id).find((i) => i.id === invoiceId)!;
    const value = amount ?? summary.remaining;
    if (value <= 0) throw new BusinessError('Esta fatura não possui saldo a pagar.');
    if (value > summary.remaining) throw new BusinessError('O pagamento excede o saldo em aberto da fatura.');
    const card = get<{ name: string }>(db, 'SELECT name FROM credit_cards WHERE id = ?', inv.card_id)!;
    return run(db, `INSERT INTO transactions (household_id, kind, account_id, amount, date, description, responsible_person_id, notes, status, invoice_id)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, hh, 'card_payment', accountId, value, date, `Pagamento fatura ${card.name} ${summary.referenceMonth.slice(5)}/${summary.referenceMonth.slice(0, 4)}`,
    personId, notes, 'confirmed', invoiceId).lastInsertRowid;
  });
}

export function deletePayment(db: DB, hh: number, paymentId: number): void {
  const t = owned<{ kind: string }>(db, 'transactions', paymentId, hh, 'Pagamento');
  if (t.kind !== 'card_payment') throw new BusinessError('Este lançamento não é um pagamento de fatura.');
  run(db, 'DELETE FROM transactions WHERE id = ?', paymentId);
}

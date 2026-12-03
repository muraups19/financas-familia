import { type ISODate, makeDate, parts, addMonths } from './dates.ts';

/**
 * Credit card billing-cycle rules.
 *
 * An invoice is identified by its reference month (YYYY-MM) = the month of its DUE date.
 * - due date   = dueDay of the reference month (clamped to month length)
 * - closing    = closingDay of the reference month when closingDay < dueDay,
 *                otherwise closingDay of the previous month.
 * A purchase belongs to the first invoice whose closing date is AFTER the purchase date
 * (a purchase made on the closing day itself goes to the next invoice).
 * Installment k (0-based) belongs to that invoice + k months.
 */
export interface CardCycle {
  closingDay: number;
  dueDay: number;
}

export interface InvoicePeriod {
  referenceMonth: string; // YYYY-MM
  closingDate: ISODate;
  dueDate: ISODate;
}

export function invoiceForMonth(card: CardCycle, referenceMonth: string): InvoicePeriod {
  const [y, m] = referenceMonth.split('-').map(Number);
  const dueDate = makeDate(y, m, card.dueDay);
  const closingDate = card.closingDay < card.dueDay
    ? makeDate(y, m, card.closingDay)
    : makeDate(y, m - 1, card.closingDay);
  return { referenceMonth, closingDate, dueDate };
}

export function invoiceForPurchase(card: CardCycle, purchaseDate: ISODate): InvoicePeriod {
  const { y, m } = parts(purchaseDate);
  // Start from the invoice due in the purchase month and move forward until closing > purchase.
  let ref = makeDate(y, m, 1).slice(0, 7);
  for (let i = 0; i < 3; i++) {
    const inv = invoiceForMonth(card, ref);
    if (inv.closingDate > purchaseDate) return inv;
    ref = addMonths(ref + '-01', 1, 1).slice(0, 7);
  }
  return invoiceForMonth(card, ref);
}

export function installmentInvoices(card: CardCycle, purchaseDate: ISODate, count: number): InvoicePeriod[] {
  const first = invoiceForPurchase(card, purchaseDate);
  return Array.from({ length: count }, (_, k) =>
    invoiceForMonth(card, addMonths(first.referenceMonth + '-01', k, 1).slice(0, 7)),
  );
}

export type InvoiceStatus = 'open' | 'closed' | 'paid' | 'overdue' | 'empty';

export function invoiceStatus(inv: { closingDate: ISODate; dueDate: ISODate; total: number; paid: number }, today: ISODate): InvoiceStatus {
  if (inv.total > 0 && inv.paid >= inv.total) return 'paid';
  if (today < inv.closingDate) return inv.total === 0 ? 'empty' : 'open';
  if (inv.total === 0) return inv.paid > 0 ? 'paid' : 'empty';
  if (today > inv.dueDate) return 'overdue';
  return 'closed';
}

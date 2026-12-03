import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, splitInstallments } from '../shared/money.ts';
import { invoiceForPurchase, installmentInvoices, invoiceStatus } from '../shared/billing.ts';
import { addMonths, monthsBetween, isValidISODate } from '../shared/dates.ts';

test('parseMoney handles pt-BR and plain formats', () => {
  assert.equal(parseMoney('1.234,56'), 123456);
  assert.equal(parseMoney('R$ 5.000'), 500000);
  assert.equal(parseMoney('5000'), 500000);
  assert.equal(parseMoney('12,5'), 1250);
  assert.equal(parseMoney('12.50'), 1250);
  assert.equal(parseMoney('-30,00'), -3000);
  assert.equal(parseMoney('abc'), null);
  assert.equal(parseMoney('1,234,5'), null);
});

test('splitInstallments keeps the exact total', () => {
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
  for (const [t, n] of [[99999, 7], [100, 1], [12345, 12]]) {
    assert.equal(splitInstallments(t, n).reduce((a, b) => a + b, 0), t);
  }
});

test('invoice cycle: closing before due day (same month)', () => {
  const card = { closingDay: 3, dueDay: 10 };
  assert.equal(invoiceForPurchase(card, '2026-03-02').referenceMonth, '2026-03');
  // on closing day → next invoice
  assert.equal(invoiceForPurchase(card, '2026-03-03').referenceMonth, '2026-04');
  assert.equal(invoiceForPurchase(card, '2026-03-20').referenceMonth, '2026-04');
});

test('invoice cycle: closing after due day (closes previous month)', () => {
  const card = { closingDay: 25, dueDay: 5 };
  const inv = invoiceForPurchase(card, '2026-03-20');
  assert.deepEqual(inv, { referenceMonth: '2026-04', closingDate: '2026-03-25', dueDate: '2026-04-05' });
  assert.equal(invoiceForPurchase(card, '2026-03-25').referenceMonth, '2026-05');
  // year boundary
  assert.equal(invoiceForPurchase(card, '2026-12-28').referenceMonth, '2027-02');
});

test('installments land in consecutive invoices, day clamped', () => {
  const inv = installmentInvoices({ closingDay: 31, dueDay: 8 }, '2026-01-15', 3);
  assert.deepEqual(inv.map((i) => i.referenceMonth), ['2026-02', '2026-03', '2026-04']);
  assert.equal(inv[1].closingDate, '2026-02-28');
});

test('invoice status', () => {
  const base = { closingDate: '2026-03-03', dueDate: '2026-03-10' };
  assert.equal(invoiceStatus({ ...base, total: 100, paid: 0 }, '2026-03-01'), 'open');
  assert.equal(invoiceStatus({ ...base, total: 100, paid: 0 }, '2026-03-05'), 'closed');
  assert.equal(invoiceStatus({ ...base, total: 100, paid: 0 }, '2026-03-11'), 'overdue');
  assert.equal(invoiceStatus({ ...base, total: 100, paid: 100 }, '2026-03-11'), 'paid');
});

test('date helpers', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.deepEqual(monthsBetween('2026-11-15', '2027-02-01'), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.equal(isValidISODate('2026-02-30'), false);
  assert.equal(isValidISODate('2026-02-28'), true);
});

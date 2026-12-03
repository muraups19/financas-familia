import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, categoryId } from './helpers.ts';
import { createPerson } from '../server/services/people.ts';
import { createAccount, listAccounts } from '../server/services/accounts.ts';
import { createCard, listCards, listInvoices, createPurchase, payInvoice, updatePurchase, setPurchaseStatus, deletePurchase, getPurchase, deletePayment } from '../server/services/cards.ts';
import { totals, breakdown, cardReport } from '../server/services/reports.ts';
import { settlements } from '../server/services/settlements.ts';

function base() {
  const { db, hh } = setup();
  const owner = createPerson(db, hh, { name: 'Grasielli' });
  const mom = createPerson(db, hh, { name: 'Mãe' });
  const acc = createAccount(db, hh, { institution: 'Bradesco', name: 'Corrente', type: 'checking', ownerPersonId: owner, initialBalance: 1_000_000, initialBalanceDate: '2026-01-01' });
  const card = createCard(db, hh, { name: 'Visa Bradesco', institution: 'Bradesco', ownerPersonId: owner, defaultUserPersonId: mom, accountId: acc, creditLimit: 500_000, closingDay: 25, dueDay: 5 });
  return { db, hh, owner, mom, acc, card };
}

test('installments are distributed across monthly invoices and count once as expense', () => {
  const { db, hh, mom, acc, card } = base();
  const pid = createPurchase(db, hh, { cardId: card, description: 'Geladeira', totalAmount: 300_000, installmentsCount: 3, purchaseDate: '2026-03-20', categoryId: categoryId(db, hh, 'Moradia'), responsiblePersonId: mom });
  const p = getPurchase(db, hh, pid);
  assert.deepEqual(p.installments.map((i) => [i.referenceMonth, i.amount]), [['2026-04', 100_000], ['2026-05', 100_000], ['2026-06', 100_000]]);

  // limit
  let c = listCards(db, hh)[0];
  assert.equal(c.usedLimit, 300_000);
  assert.equal(c.availableLimit, 200_000);

  // expense recognised per installment on due date
  assert.equal(totals(db, hh, { from: '2026-04-01', to: '2026-04-30' }).expense, 100_000);
  assert.equal(totals(db, hh, { from: '2026-01-01', to: '2026-12-31' }).expense, 300_000);

  // paying the invoice does not create a second expense; it moves money out of the account
  const inv = listInvoices(db, hh, card).find((i) => i.referenceMonth === '2026-04')!;
  const payId = payInvoice(db, hh, inv.id!, { date: '2026-04-05' });
  assert.equal(totals(db, hh, { from: '2026-01-01', to: '2026-12-31' }).expense, 300_000);
  assert.equal(listAccounts(db, hh).find((a) => a.id === acc)!.balance, 900_000);
  assert.equal(listInvoices(db, hh, card).find((i) => i.id === inv.id)!.status, 'paid');
  c = listCards(db, hh)[0];
  assert.equal(c.availableLimit, 300_000);

  // responsible person and funder
  assert.equal(breakdown(db, hh, { from: '2026-01-01', to: '2026-12-31' }, 'person').find((r) => r.key === mom)!.expense, 300_000);
  assert.equal(settlements(db, hh, {}).pairs[0].outstanding, 300_000);

  // cannot overpay
  assert.throws(() => payInvoice(db, hh, inv.id!, { date: '2026-04-06', amount: 1 }), /saldo/);

  // locked once any installment is in a paid invoice
  assert.throws(() => updatePurchase(db, hh, pid, { cardId: card, description: 'Geladeira', totalAmount: 200_000, installmentsCount: 3, purchaseDate: '2026-03-20' }), /pagas/);
  updatePurchase(db, hh, pid, { cardId: card, description: 'Geladeira nova', totalAmount: 300_000, installmentsCount: 3, purchaseDate: '2026-03-20', responsiblePersonId: mom });
  assert.throws(() => setPurchaseStatus(db, hh, pid, { status: 'cancelled' }), /pagas/);
  assert.throws(() => deletePurchase(db, hh, pid), /pagas/);

  // removing the payment unlocks it
  deletePayment(db, hh, payId);
  updatePurchase(db, hh, pid, { cardId: card, description: 'Geladeira', totalAmount: 120_000, installmentsCount: 2, purchaseDate: '2026-03-20' });
  assert.deepEqual(getPurchase(db, hh, pid).installments.map((i) => i.amount), [60_000, 60_000]);
  setPurchaseStatus(db, hh, pid, { status: 'cancelled' });
  assert.equal(totals(db, hh, { from: '2026-01-01', to: '2026-12-31' }).expense, 0);
  assert.equal(listCards(db, hh)[0].usedLimit, 0);
});

test('partial invoice payments and card report', () => {
  const { db, hh, card } = base();
  createPurchase(db, hh, { cardId: card, description: 'Mercado', totalAmount: 50_000, purchaseDate: '2026-03-01' });
  createPurchase(db, hh, { cardId: card, description: 'Notebook', totalAmount: 600_000, installmentsCount: 10, purchaseDate: '2026-03-01' });
  const inv = listInvoices(db, hh, card)[0];
  assert.equal(inv.total, 110_000);
  payInvoice(db, hh, inv.id!, { date: '2026-04-01', amount: 10_000 });
  const after = listInvoices(db, hh, card)[0];
  assert.equal(after.remaining, 100_000);
  assert.notEqual(after.status, 'paid');
  const rep = cardReport(db, hh, { from: '2026-01-01', to: '2026-12-31', personId: null, accountId: null, categoryId: null });
  assert.equal(rep.spending[0].expense, 50_000 + 60_000 * 9); // 9 installments due in 2026 (Mar..Nov invoices)
});

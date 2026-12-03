import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newHousehold } from './harness.ts';

async function base() {
  const h = await newHousehold();
  const { u } = h;
  const owner = await u.rpc('save_person', { p: { name: 'Grasielli' } });
  const mom = await u.rpc('save_person', { p: { name: 'Mãe' } });
  const acc = await u.rpc('save_account', { p: { institution: 'Bradesco', name: 'Corrente', type: 'checking', ownerPersonId: owner, initialBalance: 1_000_000, initialBalanceDate: '2026-01-01' } });
  const card = await u.rpc('save_card', { p: { name: 'Visa Bradesco', institution: 'Bradesco', ownerPersonId: owner, defaultUserPersonId: mom, accountId: acc, creditLimit: 500_000, closingDay: 25, dueDay: 5 } });
  const totals = async (from: string, to: string) => (await u.rpc('dashboard', { p: { from, to } })).totals;
  const invoices = () => u.rpc<any[]>('list_invoices', { p_card: card });
  const cardRow = async () => (await u.rpc<any[]>('list_cards'))[0];
  return { ...h, owner, mom, acc, card, totals, invoices, cardRow };
}

test('installments are distributed across monthly invoices and count once as expense', async () => {
  const { u, mom, acc, card, cat, totals, invoices, cardRow } = await base();
  const pid = await u.rpc('save_purchase', { p: { cardId: card, description: 'Geladeira', totalAmount: 300_000, installmentsCount: 3, purchaseDate: '2026-03-20', categoryId: cat('Moradia'), responsiblePersonId: mom } });
  const p = await u.rpc('purchase_detail', { p_id: pid });
  assert.deepEqual(p.installments.map((i: any) => [i.referenceMonth, i.amount]), [['2026-04', 100_000], ['2026-05', 100_000], ['2026-06', 100_000]]);

  assert.equal((await cardRow()).usedLimit, 300_000);
  assert.equal((await cardRow()).availableLimit, 200_000);
  assert.equal((await totals('2026-04-01', '2026-04-30')).expense, 100_000);
  assert.equal((await totals('2026-01-01', '2026-12-31')).expense, 300_000);

  const inv = (await invoices()).find((i) => i.referenceMonth === '2026-04');
  const payId = await u.rpc('pay_invoice', { p_invoice: inv.id, p: { date: '2026-04-05' } });
  assert.equal((await totals('2026-01-01', '2026-12-31')).expense, 300_000, 'payment is not a second expense');
  assert.equal((await u.rpc<any[]>('list_accounts')).find((a) => a.id === acc).balance, 900_000);
  assert.equal((await invoices()).find((i) => i.id === inv.id).status, 'paid');
  assert.equal((await cardRow()).availableLimit, 300_000);
  const detail = await u.rpc('invoice_detail', { p_id: inv.id });
  assert.equal(detail.items.length, 1);
  assert.equal(detail.payments.length, 1);

  const byPerson = (await u.rpc('report_breakdown', { p: { from: '2026-01-01', to: '2026-12-31', group: 'person' } })).rows;
  assert.equal(byPerson.find((r: any) => r.key === mom).expense, 300_000);
  assert.equal((await u.rpc('settlements', { p: {} })).pairs[0].outstanding, 300_000);

  await assert.rejects(u.rpc('pay_invoice', { p_invoice: inv.id, p: { date: '2026-04-06', amount: 1 } }), /saldo/);
  await assert.rejects(u.rpc('save_purchase', { p: { id: pid, cardId: card, description: 'Geladeira', totalAmount: 200_000, installmentsCount: 3, purchaseDate: '2026-03-20' } }), /pagas/);
  await u.rpc('save_purchase', { p: { id: pid, cardId: card, description: 'Geladeira nova', totalAmount: 300_000, installmentsCount: 3, purchaseDate: '2026-03-20', responsiblePersonId: mom } });
  await assert.rejects(u.rpc('set_purchase_status', { p_id: pid, p_status: 'cancelled' }), /pagas/);
  await assert.rejects(u.rpc('delete_purchase', { p_id: pid }), /pagas/);

  await u.rpc('delete_payment', { p_id: payId });
  await u.rpc('save_purchase', { p: { id: pid, cardId: card, description: 'Geladeira', totalAmount: 120_000, installmentsCount: 2, purchaseDate: '2026-03-20' } });
  assert.deepEqual((await u.rpc('purchase_detail', { p_id: pid })).installments.map((i: any) => i.amount), [60_000, 60_000]);
  await u.rpc('set_purchase_status', { p_id: pid, p_status: 'cancelled' });
  assert.equal((await totals('2026-01-01', '2026-12-31')).expense, 0);
  assert.equal((await cardRow()).usedLimit, 0);
});

test('purchase on closing day goes to next invoice; uneven split keeps cents', async () => {
  const { u, card } = await base();
  const pid = await u.rpc('save_purchase', { p: { cardId: card, description: 'Curso', totalAmount: 100_00 + 1, installmentsCount: 3, purchaseDate: '2026-03-25' } });
  const inst = (await u.rpc('purchase_detail', { p_id: pid })).installments;
  assert.equal(inst[0].referenceMonth, '2026-05');
  assert.equal(inst.reduce((s: number, i: any) => s + i.amount, 0), 100_01);
});

test('partial invoice payments and card report', async () => {
  const { u, card, invoices } = await base();
  await u.rpc('save_purchase', { p: { cardId: card, description: 'Mercado', totalAmount: 50_000, purchaseDate: '2026-03-01' } });
  await u.rpc('save_purchase', { p: { cardId: card, description: 'Notebook', totalAmount: 600_000, installmentsCount: 10, purchaseDate: '2026-03-01' } });
  const inv = (await invoices())[0];
  assert.equal(inv.total, 110_000);
  await u.rpc('pay_invoice', { p_invoice: inv.id, p: { date: '2026-04-01', amount: 10_000 } });
  const after = (await invoices())[0];
  assert.equal(after.remaining, 100_000);
  assert.notEqual(after.status, 'paid');
  const rep = await u.rpc('report_cards', { p: { from: '2026-01-01', to: '2026-12-31' } });
  assert.equal(rep.spending[0].expense, 50_000 + 60_000 * 9);
});

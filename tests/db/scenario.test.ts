/**
 * Acceptance scenario: Grasielli owns Sicredi and Bradesco; Bradesco is used by her mother.
 * Mother spends R$5.000 on Bradesco; Grasielli transfers R$5.000 Sicredi → Bradesco to cover it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newHousehold } from './harness.ts';

test('Grasielli / mother scenario', async () => {
  const { u, cat } = await newHousehold('Grasielli');
  const gra = await u.rpc('save_person', { p: { name: 'Grasielli', color: '#7c3aed' } });
  const mom = await u.rpc('save_person', { p: { name: 'Mãe', color: '#db2777' } });
  const sicredi = await u.rpc('save_account', { p: { institution: 'Sicredi', name: 'Conta pessoal', type: 'checking', ownerPersonId: gra, usageMode: 'exclusive', userIds: [gra], initialBalance: 1_000_000, initialBalanceDate: '2026-01-01' } });
  const bradesco = await u.rpc('save_account', { p: { institution: 'Bradesco', name: 'Conta da mãe', type: 'checking', ownerPersonId: gra, usageMode: 'exclusive', userIds: [mom], initialBalance: 0, initialBalanceDate: '2026-01-01' } });
  const accounts = async () => (await u.rpc<any[]>('list_accounts'));
  const bra = (await accounts()).find((a) => a.id === bradesco);
  assert.equal(bra.ownerPersonId, gra, 'owner is Grasielli');
  assert.equal(bra.suggestedPersonId, mom, 'default user suggestion is the mother');

  const food = cat('Alimentação'), health = cat('Saúde');
  for (const [amount, date, description, categoryId] of [[200_000, '2026-03-05', 'Mercado', food], [250_000, '2026-03-10', 'Farmácia e consultas', health], [50_000, '2026-03-12', 'Padaria', food]] as const)
    await u.rpc('save_transaction', { p: { kind: 'expense', accountId: bradesco, amount, date, description, categoryId, responsiblePersonId: mom } });

  await u.rpc('save_transfer', { p: { fromAccountId: sicredi, toAccountId: bradesco, amount: 500_000, date: '2026-03-15', purpose: 'expense_coverage', responsiblePersonId: gra, beneficiaryPersonId: mom, description: 'Cobertura despesas da mãe' } });

  const after = await accounts();
  assert.equal(after.find((a) => a.id === sicredi).balance, 500_000);
  assert.equal(after.find((a) => a.id === bradesco).balance, 0);

  const range = { from: '2026-03-01', to: '2026-03-31' };
  const byPerson = (await u.rpc('report_breakdown', { p: { ...range, group: 'person' } })).rows;
  assert.equal(byPerson.find((r: any) => r.key === mom).expense, 500_000);
  assert.equal(byPerson.find((r: any) => r.key === gra), undefined, 'Grasielli did not spend anything herself');

  const s = await u.rpc('settlements', { p: {} });
  const g = s.people.find((p: any) => p.personId === gra);
  const m = s.people.find((p: any) => p.personId === mom);
  assert.equal(g.fundedForOthers, 500_000);
  assert.equal(g.coverageSent, 500_000);
  assert.equal(m.spent, 500_000);
  assert.equal(m.spentOthersMoney, 500_000);
  assert.equal(s.pairs.length, 1);
  assert.equal(s.pairs[0].debtor, mom);
  assert.equal(s.pairs[0].creditor, gra);
  assert.equal(s.pairs[0].outstanding, 500_000, 'not double counted (expense + coverage transfer)');
  assert.equal(s.coverage[0].countedAsFunding, false);
  const byFunder = (await u.rpc('report_breakdown', { p: { ...range, group: 'funder' } })).rows;
  assert.equal(byFunder.find((r: any) => r.key === gra).expense, 500_000);

  const dash = await u.rpc('dashboard', { p: range });
  assert.deepEqual(dash.totals, { income: 0, expense: 500_000, result: -500_000 }, 'transfer is not income/expense');
  assert.equal(dash.balance.consolidated, 500_000);
  assert.equal(dash.byPerson.find((r: any) => r.key === mom).expense, 500_000);
  const year = (await u.rpc<any[]>('report_years', { p: {} })).find((y) => y.year === 2026);
  assert.equal(year.expense, 500_000);
  assert.equal(year.income, 0);
  assert.equal(year.transfers, 500_000);
  assert.equal((await u.rpc('report_annual', { p: { year: 2026 } })).months[2].expense, 500_000);
  assert.equal((await u.rpc('list_movements', { p: range })).totals.expense, 500_000);
  assert.equal((await u.rpc('report_transfers', { p: range })).byPurpose.expense_coverage, 500_000);

  const gView = await u.rpc('dashboard', { p: { ...range, personId: gra } });
  assert.equal(gView.balance.consolidated, 500_000);
  assert.equal(gView.totals.expense, 0);
  const mView = await u.rpc('dashboard', { p: { ...range, personId: mom } });
  assert.equal(mView.totals.expense, 500_000);
  const bView = await u.rpc('dashboard', { p: { ...range, accountId: bradesco } });
  assert.equal(bView.balance.consolidated, 0);
  assert.equal(bView.totals.expense, 500_000);

  // settle: mother reimburses R$2.000 to Grasielli, then a manual adjustment of R$1.000
  await u.rpc('save_transfer', { p: { fromAccountId: bradesco, toAccountId: sicredi, amount: 200_000, date: '2026-03-20', purpose: 'reimbursement', responsiblePersonId: mom, beneficiaryPersonId: gra } });
  await u.rpc('create_adjustment', { p: { debtorPersonId: mom, creditorPersonId: gra, amount: 100_000, date: '2026-03-21' } });
  const s2 = await u.rpc('settlements', { p: {} });
  assert.equal(s2.pairs[0].outstanding, 200_000);
  await assert.rejects(u.rpc('create_adjustment', { p: { debtorPersonId: mom, creditorPersonId: gra, amount: 300_000, date: '2026-03-22' } }), /excede/);
});

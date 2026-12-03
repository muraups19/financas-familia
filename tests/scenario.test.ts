/**
 * Acceptance scenario: Grasielli owns Sicredi and Bradesco; Bradesco is used by her mother.
 * Mother spends R$5.000 on Bradesco; Grasielli transfers R$5.000 Sicredi → Bradesco to cover it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, categoryId } from './helpers.ts';
import { createPerson } from '../server/services/people.ts';
import { createAccount, listAccounts } from '../server/services/accounts.ts';
import { createTransaction, listMovements } from '../server/services/transactions.ts';
import { createTransfer } from '../server/services/transfers.ts';
import { dashboard, breakdown, totals, yearsOverview, annual, transferReport } from '../server/services/reports.ts';
import { settlements } from '../server/services/settlements.ts';

test('Grasielli / mother scenario', () => {
  const { db, hh } = setup();
  // 1. people
  const gra = createPerson(db, hh, { name: 'Grasielli', color: '#7c3aed' });
  const mom = createPerson(db, hh, { name: 'Mãe', color: '#db2777' });
  // 2+3. accounts both owned by Grasielli; Bradesco used exclusively by mother
  const sicredi = createAccount(db, hh, { institution: 'Sicredi', name: 'Conta pessoal', type: 'checking', ownerPersonId: gra, usageMode: 'exclusive', userIds: [gra], initialBalance: 1_000_000, initialBalanceDate: '2026-01-01' });
  const bradesco = createAccount(db, hh, { institution: 'Bradesco', name: 'Conta da mãe', type: 'checking', ownerPersonId: gra, usageMode: 'exclusive', userIds: [mom], initialBalance: 0, initialBalanceDate: '2026-01-01' });
  const accs = listAccounts(db, hh);
  const bra = accs.find((a) => a.id === bradesco)!;
  assert.equal(bra.ownerPersonId, gra, 'owner is Grasielli');
  assert.equal(bra.suggestedPersonId, mom, 'default user suggestion is the mother');

  // 4. R$5.000 of expenses attributed to the mother (3 purchases)
  const food = categoryId(db, hh, 'Alimentação');
  const health = categoryId(db, hh, 'Saúde');
  createTransaction(db, hh, { kind: 'expense', accountId: bradesco, amount: 200_000, date: '2026-03-05', description: 'Mercado', categoryId: food, responsiblePersonId: mom });
  createTransaction(db, hh, { kind: 'expense', accountId: bradesco, amount: 250_000, date: '2026-03-10', description: 'Farmácia e consultas', categoryId: health, responsiblePersonId: mom });
  createTransaction(db, hh, { kind: 'expense', accountId: bradesco, amount: 50_000, date: '2026-03-12', description: 'Padaria', categoryId: food, responsiblePersonId: mom });

  // 5. Transfer R$5.000 Sicredi → Bradesco attributed to Grasielli, covering mother's expenses
  createTransfer(db, hh, { fromAccountId: sicredi, toAccountId: bradesco, amount: 500_000, date: '2026-03-15', purpose: 'expense_coverage', responsiblePersonId: gra, beneficiaryPersonId: mom, description: 'Cobertura despesas da mãe' });

  // 6. balances
  const after = listAccounts(db, hh);
  assert.equal(after.find((a) => a.id === sicredi)!.balance, 500_000);
  assert.equal(after.find((a) => a.id === bradesco)!.balance, 0);

  const range = { from: '2026-03-01', to: '2026-03-31', personId: null, accountId: null, categoryId: null };
  // 7. R$5.000 of expenses attributed to the mother
  const byPerson = breakdown(db, hh, range, 'person');
  assert.equal(byPerson.find((r) => r.key === mom)!.expense, 500_000);
  assert.equal(byPerson.find((r) => r.key === gra), undefined, 'Grasielli did not spend anything herself');

  // 8. R$5.000 funded by Grasielli
  const s = settlements(db, hh, {});
  const g = s.people.find((p) => p.personId === gra)!;
  const m = s.people.find((p) => p.personId === mom)!;
  assert.equal(g.fundedForOthers, 500_000);
  assert.equal(g.coverageSent, 500_000);
  assert.equal(m.spent, 500_000);
  assert.equal(m.spentOthersMoney, 500_000);
  assert.equal(s.pairs.length, 1);
  assert.equal(s.pairs[0].debtor, mom);
  assert.equal(s.pairs[0].creditor, gra);
  assert.equal(s.pairs[0].outstanding, 500_000, 'not double counted (expense + coverage transfer)');
  assert.equal(s.coverage[0].countedAsFunding, false);
  const byFunder = breakdown(db, hh, range, 'funder');
  assert.equal(byFunder.find((r) => r.key === gra)!.expense, 500_000);

  // 9. transfer excluded from consolidated income/expense
  const t = totals(db, hh, range);
  assert.deepEqual(t, { income: 0, expense: 500_000, result: -500_000 });

  // 10. consistent across dashboard, reports and movement totals
  const dash = dashboard(db, hh, range);
  assert.equal(dash.totals.expense, 500_000);
  assert.equal(dash.totals.income, 0);
  assert.equal(dash.balance.consolidated, 500_000);
  assert.equal(dash.byPerson.find((r) => r.key === mom)!.expense, 500_000);
  const year = yearsOverview(db, hh, {}).find((y) => y.year === 2026)!;
  assert.equal(year.expense, 500_000);
  assert.equal(year.income, 0);
  assert.equal(year.transfers, 500_000);
  assert.equal(annual(db, hh, 2026, {}).months[2].expense, 500_000);
  assert.equal(listMovements(db, hh, { from: range.from, to: range.to }).totals.expense, 500_000);
  assert.equal(transferReport(db, hh, range).byPurpose.expense_coverage, 500_000);
  // Grasielli's individual view: her owned accounts carry both balances, mother's expenses are not hers
  const gView = dashboard(db, hh, { ...range, personId: gra });
  assert.equal(gView.balance.consolidated, 500_000);
  assert.equal(gView.totals.expense, 0);
  const mView = dashboard(db, hh, { ...range, personId: mom });
  assert.equal(mView.totals.expense, 500_000);
  // account view
  const bView = dashboard(db, hh, { ...range, accountId: bradesco });
  assert.equal(bView.balance.consolidated, 0);
  assert.equal(bView.totals.expense, 500_000);
});

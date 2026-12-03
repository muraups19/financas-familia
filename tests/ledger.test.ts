import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, categoryId } from './helpers.ts';
import { createPerson, deletePerson, updatePerson } from '../server/services/people.ts';
import { createAccount, listAccounts, updateAccount } from '../server/services/accounts.ts';
import { createTransaction, updateTransaction, deleteTransaction, setTransactionStatus } from '../server/services/transactions.ts';
import { createTransfer, updateTransfer, setTransferStatus, deleteTransfer } from '../server/services/transfers.ts';
import { totals } from '../server/services/reports.ts';
import { all, get } from '../server/db.ts';
import { register } from '../server/auth.ts';
import { ValidationError } from '../shared/validation.ts';

function base() {
  const { db, hh } = setup();
  const a = createPerson(db, hh, { name: 'Ana' });
  const b = createPerson(db, hh, { name: 'Bruno' });
  const acc1 = createAccount(db, hh, { institution: 'Nubank', name: 'NU', type: 'digital_wallet', ownerPersonId: a, usageMode: 'shared', userIds: [a, b], defaultUserId: b, initialBalance: 100_000, initialBalanceDate: '2026-01-01' });
  const acc2 = createAccount(db, hh, { institution: 'Itaú', name: 'Corrente', type: 'checking', ownerPersonId: b, initialBalance: 0, initialBalanceDate: '2026-01-01' });
  const bal = (id: number) => listAccounts(db, hh).find((x) => x.id === id)!;
  return { db, hh, a, b, acc1, acc2, bal };
}

test('account usage rules and default user suggestion', () => {
  const { db, hh, a, b, acc1, acc2, bal } = base();
  assert.equal(bal(acc1).suggestedPersonId, b, 'shared account suggests the default user');
  assert.equal(bal(acc2).suggestedPersonId, null, 'no fixed user → no suggestion');
  assert.throws(() => createAccount(db, hh, { institution: 'X', name: 'Y', type: 'cash', usageMode: 'exclusive', userIds: [a, b] }), ValidationError);
  assert.throws(() => createAccount(db, hh, { institution: 'X', name: 'Y', type: 'bogus' }), ValidationError);
  // responsible may differ from suggestion: Ana spends on Bruno-default account
  createTransaction(db, hh, { kind: 'expense', accountId: acc1, amount: 1000, date: '2026-02-01', description: 'x', responsiblePersonId: a });
  assert.equal(bal(acc1).balance, 99_000);
});

test('balances derive from initial balance + confirmed rows; pending/cancelled ignored', () => {
  const { db, hh, acc1, bal } = base();
  const [inc] = createTransaction(db, hh, { kind: 'income', accountId: acc1, amount: 50_000, date: '2026-02-01', description: 'Salário', categoryId: categoryId(db, hh, 'Salário') });
  createTransaction(db, hh, { kind: 'expense', accountId: acc1, amount: 30_000, date: '2026-02-02', description: 'Aluguel', status: 'pending' });
  assert.equal(bal(acc1).balance, 150_000);
  assert.equal(bal(acc1).projectedBalance, 120_000);
  setTransactionStatus(db, hh, inc, { status: 'cancelled' });
  assert.equal(bal(acc1).balance, 100_000);
  assert.equal(totals(db, hh, { from: '2026-02-01', to: '2026-02-28' }).income, 0);
});

test('category kind must match transaction kind', () => {
  const { db, hh, acc1 } = base();
  assert.throws(() => createTransaction(db, hh, { kind: 'expense', accountId: acc1, amount: 100, date: '2026-02-01', description: 'x', categoryId: categoryId(db, hh, 'Salário') }), /despesa/);
});

test('transactions cannot predate the account opening balance', () => {
  const { db, hh, acc1 } = base();
  assert.throws(() => createTransaction(db, hh, { kind: 'expense', accountId: acc1, amount: 100, date: '2025-12-31', description: 'x' }), /saldo inicial/);
  createTransaction(db, hh, { kind: 'expense', accountId: acc1, amount: 100, date: '2026-01-05', description: 'x' });
  assert.throws(() => updateAccount(db, hh, acc1, { institution: 'Nubank', name: 'NU', type: 'checking', initialBalanceDate: '2026-02-01' }), /posterior/);
});

test('transfers create linked legs that stay consistent on edit, cancel and delete', () => {
  const { db, hh, a, b, acc1, acc2, bal } = base();
  const [id] = createTransfer(db, hh, { fromAccountId: acc1, toAccountId: acc2, amount: 40_000, date: '2026-02-10', purpose: 'between_people', responsiblePersonId: a, beneficiaryPersonId: b });
  const legs = () => all<{ kind: string; account_id: number; amount: number; status: string }>(db, 'SELECT kind, account_id, amount, status FROM transactions WHERE transfer_id = ? ORDER BY kind', id);
  assert.equal(legs().length, 2);
  assert.equal(bal(acc1).balance, 60_000);
  assert.equal(bal(acc2).balance, 40_000);
  // not income / expense
  assert.deepEqual(totals(db, hh, { from: '2026-01-01', to: '2026-12-31' }), { income: 0, expense: 0, result: 0 });

  updateTransfer(db, hh, id, { fromAccountId: acc2, toAccountId: acc1, amount: 10_000, date: '2026-02-11', purpose: 'general' });
  assert.deepEqual(legs().map((l) => [l.kind, l.account_id, l.amount]), [['transfer_in', acc1, 10_000], ['transfer_out', acc2, 10_000]]);
  assert.equal(bal(acc1).balance, 110_000);
  assert.equal(bal(acc2).balance, -10_000);

  setTransferStatus(db, hh, id, { status: 'cancelled' });
  assert.ok(legs().every((l) => l.status === 'cancelled'));
  assert.equal(bal(acc1).balance, 100_000);

  deleteTransfer(db, hh, id);
  assert.equal(legs().length, 0);
});

test('transfer legs cannot be edited as plain transactions', () => {
  const { db, hh, acc1, acc2 } = base();
  const [id] = createTransfer(db, hh, { fromAccountId: acc1, toAccountId: acc2, amount: 1000, date: '2026-02-10' });
  const leg = all<{ id: number }>(db, 'SELECT id FROM transactions WHERE transfer_id = ?', id)[0].id;
  assert.throws(() => deleteTransaction(db, hh, leg), /transferência/);
  assert.throws(() => createTransfer(db, hh, { fromAccountId: acc1, toAccountId: acc1, amount: 1000, date: '2026-02-10' }), ValidationError);
});

test('recurrence: monthly series, future occurrences pending, edit/delete future', () => {
  const { db, hh, acc1 } = base();
  const ids = createTransaction(db, hh, { kind: 'expense', accountId: acc1, amount: 10_000, date: '2026-01-31', description: 'Academia', recurrence: { frequency: 'monthly', occurrences: 4 } });
  assert.equal(ids.length, 4);
  const rows = () => all<{ id: number; date: string; amount: number; status: string }>(db, 'SELECT id, date, amount, status FROM transactions WHERE id IN (' + ids.join(',') + ') ORDER BY date');
  assert.deepEqual(rows().map((r) => r.date), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  updateTransaction(db, hh, ids[2], { accountId: acc1, amount: 12_000, date: '2026-03-31', description: 'Academia+', scope: 'future' });
  assert.deepEqual(rows().map((r) => r.amount), [10_000, 10_000, 12_000, 12_000]);
  deleteTransaction(db, hh, ids[2], 'future');
  assert.equal(rows().length, 2);
});

test('people referenced by records cannot be deleted, only deactivated', () => {
  const { db, hh, a } = base();
  assert.throws(() => deletePerson(db, hh, a), /Desative/);
  updatePerson(db, hh, a, { name: 'Ana', active: false });
  const lonely = createPerson(db, hh, { name: 'Temp' });
  deletePerson(db, hh, lonely);
});

test('household isolation', () => {
  const one = base();
  const otherUser = register(one.db, { email: 'other@ex.com', password: 'password123', name: 'Outro' });
  const hh2 = get<{ household_id: number }>(one.db, 'SELECT household_id FROM users WHERE id = ?', otherUser)!.household_id;
  assert.notEqual(hh2, one.hh);
  assert.throws(() => createTransaction(one.db, hh2, { kind: 'expense', accountId: one.acc1, amount: 1, date: '2026-02-01', description: 'x' }), /não encontrad/);
  assert.throws(() => updatePerson(one.db, hh2, one.a, { name: 'hack' }), /não encontrad/);
  assert.equal(listAccounts(one.db, hh2).length, 0);
});

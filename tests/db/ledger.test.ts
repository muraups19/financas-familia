import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newHousehold, newAuthUser, sql } from './harness.ts';

async function base() {
  const h = await newHousehold();
  const { u } = h;
  const a = await u.rpc('save_person', { p: { name: 'Ana' } });
  const b = await u.rpc('save_person', { p: { name: 'Bruno' } });
  const acc1 = await u.rpc('save_account', { p: { institution: 'Nubank', name: 'NU', type: 'digital_wallet', ownerPersonId: a, usageMode: 'shared', userIds: [a, b], defaultUserId: b, initialBalance: 100_000, initialBalanceDate: '2026-01-01' } });
  const acc2 = await u.rpc('save_account', { p: { institution: 'Itaú', name: 'Corrente', type: 'checking', ownerPersonId: b, initialBalance: 0, initialBalanceDate: '2026-01-01' } });
  const bal = async (id: number) => (await u.rpc<any[]>('list_accounts')).find((x) => x.id === id);
  const totals = async (from: string, to: string) => (await u.rpc('dashboard', { p: { from, to } })).totals;
  return { ...h, a, b, acc1, acc2, bal, totals };
}

test('account usage rules and default user suggestion', async () => {
  const { u, a, b, acc1, acc2, bal } = await base();
  assert.equal((await bal(acc1)).suggestedPersonId, b, 'shared account suggests the default user');
  assert.equal((await bal(acc2)).suggestedPersonId, null, 'no fixed user → no suggestion');
  await assert.rejects(u.rpc('save_account', { p: { institution: 'X', name: 'Y', type: 'cash', usageMode: 'exclusive', userIds: [a, b] } }), (e: any) => e.field === 'userIds');
  await assert.rejects(u.rpc('save_account', { p: { institution: 'X', name: 'Y', type: 'bogus' } }), (e: any) => e.field === 'type');
  await u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 1000, date: '2026-02-01', description: 'x', responsiblePersonId: a } });
  assert.equal((await bal(acc1)).balance, 99_000);
});

test('balances derive from initial balance + confirmed rows; pending/cancelled ignored', async () => {
  const { u, acc1, bal, cat, totals } = await base();
  const { ids: [inc] } = await u.rpc('save_transaction', { p: { kind: 'income', accountId: acc1, amount: 50_000, date: '2026-02-01', description: 'Salário', categoryId: cat('Salário') } });
  await u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 30_000, date: '2026-02-02', description: 'Aluguel', status: 'pending' } });
  assert.equal((await bal(acc1)).balance, 150_000);
  assert.equal((await bal(acc1)).projectedBalance, 120_000);
  await u.rpc('set_transaction_status', { p_id: inc, p_status: 'cancelled' });
  assert.equal((await bal(acc1)).balance, 100_000);
  assert.equal((await totals('2026-02-01', '2026-02-28')).income, 0);
});

test('money must be integer cents; category kind must match', async () => {
  const { u, acc1, cat } = await base();
  await assert.rejects(u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 10.5, date: '2026-02-01', description: 'x' } }), (e: any) => e.field === 'amount');
  await assert.rejects(u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 100, date: '2026-02-01', description: 'x', categoryId: cat('Salário') } }), /despesa/);
});

test('transactions cannot predate the account opening balance', async () => {
  const { u, acc1 } = await base();
  await assert.rejects(u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 100, date: '2025-12-31', description: 'x' } }), /saldo inicial/);
  await u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 100, date: '2026-01-05', description: 'x' } });
  await assert.rejects(u.rpc('save_account', { p: { id: acc1, institution: 'Nubank', name: 'NU', type: 'checking', initialBalanceDate: '2026-02-01' } }), /posterior/);
});

test('transfers create linked legs that stay consistent on edit, cancel and delete', async () => {
  const { u, a, b, acc1, acc2, bal, totals } = await base();
  const { ids: [id] } = await u.rpc('save_transfer', { p: { fromAccountId: acc1, toAccountId: acc2, amount: 40_000, date: '2026-02-10', purpose: 'between_people', responsiblePersonId: a, beneficiaryPersonId: b } });
  const legs = () => sql('select kind, account_id::int, amount::int, status from transactions where transfer_id = $1 order by kind', [id]);
  assert.equal((await legs()).length, 2);
  assert.equal((await bal(acc1)).balance, 60_000);
  assert.equal((await bal(acc2)).balance, 40_000);
  assert.deepEqual(await totals('2026-01-01', '2026-12-31'), { income: 0, expense: 0, result: 0 });

  await u.rpc('save_transfer', { p: { id, fromAccountId: acc2, toAccountId: acc1, amount: 10_000, date: '2026-02-11', purpose: 'general' } });
  assert.deepEqual((await legs()).map((l) => [l.kind, l.account_id, l.amount]), [['transfer_in', acc1, 10_000], ['transfer_out', acc2, 10_000]]);
  assert.equal((await bal(acc1)).balance, 110_000);
  assert.equal((await bal(acc2)).balance, -10_000);

  await u.rpc('set_transfer_status', { p_id: id, p_status: 'cancelled' });
  assert.ok((await legs()).every((l) => l.status === 'cancelled'));
  assert.equal((await bal(acc1)).balance, 100_000);

  await u.rpc('delete_transfer', { p_id: id });
  assert.equal((await legs()).length, 0);
});

test('transfer legs cannot be edited as plain transactions', async () => {
  const { u, acc1, acc2 } = await base();
  const { ids: [id] } = await u.rpc('save_transfer', { p: { fromAccountId: acc1, toAccountId: acc2, amount: 1000, date: '2026-02-10' } });
  const [{ leg }] = await sql('select id::int as leg from transactions where transfer_id = $1 limit 1', [id]);
  await assert.rejects(u.rpc('delete_transaction', { p_id: leg }), /transferência/);
  await assert.rejects(u.rpc('save_transaction', { p: { id: leg, kind: 'expense', accountId: acc1, amount: 1, date: '2026-02-10', description: 'x' } }), /transferência/);
  await assert.rejects(u.rpc('save_transfer', { p: { fromAccountId: acc1, toAccountId: acc1, amount: 1000, date: '2026-02-10' } }), (e: any) => e.field === 'toAccountId');
});

test('recurrence: monthly series, edit/delete future', async () => {
  const { u, acc1 } = await base();
  const { ids } = await u.rpc('save_transaction', { p: { kind: 'expense', accountId: acc1, amount: 10_000, date: '2026-01-31', description: 'Academia', recurrence: { frequency: 'monthly', occurrences: 4 } } });
  assert.equal(ids.length, 4);
  const rows = () => sql('select id::int, date::text, amount::int from transactions where id = any($1) order by date', [ids]);
  assert.deepEqual((await rows()).map((r) => r.date), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  await u.rpc('save_transaction', { p: { id: ids[2], kind: 'expense', accountId: acc1, amount: 12_000, date: '2026-03-31', description: 'Academia+', scope: 'future' } });
  assert.deepEqual((await rows()).map((r) => r.amount), [10_000, 10_000, 12_000, 12_000]);
  await u.rpc('delete_transaction', { p_id: ids[2], p_scope: 'future' });
  assert.equal((await rows()).length, 2);
});

test('people referenced by records cannot be deleted, only deactivated', async () => {
  const { u, a } = await base();
  await assert.rejects(u.rpc('delete_person', { p_id: a }), /Desative/);
  await u.rpc('save_person', { p: { id: a, name: 'Ana', active: false } });
  const lonely = await u.rpc('save_person', { p: { name: 'Temp' } });
  await u.rpc('delete_person', { p_id: lonely });
});

test('household isolation: RPC checks and row level security', async () => {
  const one = await base();
  const two = await newHousehold('Outro');
  await assert.rejects(two.u.rpc('save_transaction', { p: { kind: 'expense', accountId: one.acc1, amount: 1, date: '2026-02-01', description: 'x' } }), /não encontrad/);
  await assert.rejects(two.u.rpc('save_person', { p: { id: one.a, name: 'hack' } }), /não encontrad/);
  await assert.rejects(two.u.rpc('save_account', { p: { institution: 'X', name: 'Y', type: 'cash', ownerPersonId: one.a } }), /não encontrad/);
  assert.equal((await two.u.rpc<any[]>('list_accounts')).length, 0);
  // direct table access: only own rows readable, no writes at all
  assert.equal((await two.u.select('select * from people')).length, 0);
  assert.equal((await one.u.select('select * from people')).length, 2);
  await assert.rejects(one.u.select("insert into people (household_id, name) values ($1, 'x')", [one.hh]), /permission denied/);
  await assert.rejects(one.u.select('update accounts set initial_balance = 0'), /permission denied/);
  // user without household cannot read or write anything
  const stranger = await newAuthUser();
  await assert.rejects(stranger.rpc('list_people'), /família/i);
  assert.equal((await stranger.select('select * from accounts')).length, 0);
});

test('invites: a second login joins the same household', async () => {
  const { u, a } = await base();
  const code = await u.rpc<string>('create_invite');
  const partner = await newAuthUser();
  await assert.rejects(partner.rpc('join_household', { p: { code: 'WRONG123', name: 'P' } }), (e: any) => e.field === 'code');
  await partner.rpc('join_household', { p: { code, name: 'Parceiro' } });
  assert.ok((await partner.rpc<any[]>('list_people')).some((p) => p.id === a));
  assert.equal((await u.rpc('household_info')).members.length, 2);
  const third = await newAuthUser();
  await assert.rejects(third.rpc('join_household', { p: { code, name: 'X' } }), /inválido/);
});

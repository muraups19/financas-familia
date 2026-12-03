import { type DB, all, get, run, tx, BusinessError } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { ACCOUNT_TYPES, USAGE_MODES, type UsageMode } from '../../shared/constants.ts';
import { todayISO } from '../../shared/dates.ts';
import { owned, guardDelete, bool, optionalPerson } from './common.ts';
import { accountBalances } from './balances.ts';

export interface AccountUser { personId: number; isDefault: boolean }
export interface Account {
  id: number; institution: string; name: string; type: string;
  ownerPersonId: number | null; usageMode: UsageMode; users: AccountUser[];
  suggestedPersonId: number | null;
  initialBalance: number; initialBalanceDate: string; color: string; icon: string | null; active: boolean;
  balance: number; projectedBalance: number; transactionCount: number;
}

/** Rule: the suggested responsible person when registering a transaction on this account. */
export function suggestedPerson(usageMode: UsageMode, users: AccountUser[]): number | null {
  if (usageMode === 'none' || users.length === 0) return null;
  if (usageMode === 'exclusive') return users[0].personId;
  return users.find((u) => u.isDefault)?.personId ?? null;
}

export function listAccounts(db: DB, hh: number): Account[] {
  const balances = accountBalances(db, hh);
  const users = all<{ account_id: number; person_id: number; is_default: number }>(db,
    `SELECT au.* FROM account_users au JOIN accounts a ON a.id = au.account_id WHERE a.household_id = ? ORDER BY au.is_default DESC`, hh);
  const counts = new Map(all<{ account_id: number; n: number }>(db,
    `SELECT account_id, COUNT(*) AS n FROM transactions WHERE household_id = ? GROUP BY account_id`, hh).map((r) => [r.account_id, r.n]));
  return all<Record<string, unknown>>(db, 'SELECT * FROM accounts WHERE household_id = ? ORDER BY active DESC, institution, name', hh).map((r) => {
    const id = r.id as number;
    const u = users.filter((x) => x.account_id === id).map((x) => ({ personId: x.person_id, isDefault: bool(x.is_default) }));
    const b = balances.get(id)!;
    const usageMode = r.usage_mode as UsageMode;
    return {
      id, institution: r.institution as string, name: r.name as string, type: r.type as string,
      ownerPersonId: r.owner_person_id as number | null, usageMode, users: u,
      suggestedPersonId: suggestedPerson(usageMode, u),
      initialBalance: r.initial_balance as number, initialBalanceDate: r.initial_balance_date as string,
      color: r.color as string, icon: r.icon as string | null, active: bool(r.active),
      balance: b.balance, projectedBalance: b.projected, transactionCount: counts.get(id) ?? 0,
    };
  });
}

function parse(db: DB, hh: number, input: unknown, cur?: Record<string, unknown>) {
  const v = new V(input);
  const d = {
    institution: v.string('institution', { required: true, max: 60 }),
    name: v.string('name', { required: true, max: 60 }),
    type: v.enumOf('type', ACCOUNT_TYPES, { required: true }),
    ownerPersonId: v.id('ownerPersonId'),
    usageMode: v.enumOf('usageMode', USAGE_MODES, { fallback: 'none' })!,
    userIds: v.ids('userIds'),
    defaultUserId: v.id('defaultUserId'),
    initialBalance: v.cents('initialBalance', { allowNegative: true, fallback: 0 })!,
    initialBalanceDate: v.date('initialBalanceDate') ?? (cur?.initial_balance_date as string) ?? todayISO(),
    color: v.color('color', (cur?.color as string) ?? '#2563eb'),
    icon: v.string('icon', { max: 8 }),
    active: v.bool('active', cur ? bool(cur.active) : true),
  };
  // usage rules
  if (d.usageMode === 'exclusive' && d.userIds.length !== 1) v.fail('userIds', 'Uso exclusivo exige exatamente uma pessoa usuária');
  if (d.usageMode === 'shared' && d.userIds.length < 1) v.fail('userIds', 'Selecione ao menos uma pessoa usuária');
  if (d.usageMode === 'none') { d.userIds = []; d.defaultUserId = null; }
  if (d.usageMode === 'exclusive') d.defaultUserId = d.userIds[0] ?? null;
  if (d.defaultUserId !== null && !d.userIds.includes(d.defaultUserId)) v.fail('defaultUserId', 'O usuário padrão deve estar entre os usuários');
  v.done();
  optionalPerson(db, hh, d.ownerPersonId);
  for (const p of d.userIds) optionalPerson(db, hh, p);
  return d;
}

function saveUsers(db: DB, accountId: number, userIds: number[], defaultUserId: number | null): void {
  run(db, 'DELETE FROM account_users WHERE account_id = ?', accountId);
  for (const p of userIds) run(db, 'INSERT INTO account_users (account_id, person_id, is_default) VALUES (?,?,?)', accountId, p, p === defaultUserId ? 1 : 0);
}

export function createAccount(db: DB, hh: number, input: unknown): number {
  const d = parse(db, hh, input);
  return tx(db, () => {
    const id = run(db, `INSERT INTO accounts (household_id, institution, name, type, owner_person_id, usage_mode, initial_balance, initial_balance_date, color, icon, active)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, hh, d.institution, d.name, d.type, d.ownerPersonId, d.usageMode, d.initialBalance, d.initialBalanceDate, d.color, d.icon, d.active ? 1 : 0).lastInsertRowid;
    saveUsers(db, id, d.userIds, d.defaultUserId);
    return id;
  });
}

export function updateAccount(db: DB, hh: number, id: number, input: unknown): void {
  const cur = owned(db, 'accounts', id, hh, 'Conta');
  const d = parse(db, hh, input, cur);
  tx(db, () => {
    const earliest = get<{ d: string | null }>(db, 'SELECT MIN(date) AS d FROM transactions WHERE account_id = ?', id)?.d;
    if (earliest && d.initialBalanceDate > earliest) {
      throw new BusinessError('A data do saldo inicial não pode ser posterior ao primeiro lançamento da conta.');
    }
    run(db, `UPDATE accounts SET institution=?, name=?, type=?, owner_person_id=?, usage_mode=?, initial_balance=?, initial_balance_date=?, color=?, icon=?, active=? WHERE id=?`,
      d.institution, d.name, d.type, d.ownerPersonId, d.usageMode, d.initialBalance, d.initialBalanceDate, d.color, d.icon, d.active ? 1 : 0, id);
    saveUsers(db, id, d.userIds, d.defaultUserId);
  });
}

export function deleteAccount(db: DB, hh: number, id: number): void {
  owned(db, 'accounts', id, hh, 'Conta');
  tx(db, () => guardDelete(() => run(db, 'DELETE FROM accounts WHERE id = ?', id),
    'Esta conta possui lançamentos, transferências ou cartões vinculados. Desative-a para preservar o histórico.'));
}

export function assertActiveAccount(db: DB, hh: number, id: number): { owner_person_id: number | null; active: number; name: string } {
  const a = owned<{ owner_person_id: number | null; active: number; name: string }>(db, 'accounts', id, hh, 'Conta');
  if (!a.active) throw new BusinessError(`A conta "${a.name}" está inativa.`);
  return a;
}

import { type DB, all, run, tx } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { PALETTE } from '../../shared/constants.ts';
import { owned, guardDelete, bool } from './common.ts';

export interface Person {
  id: number; name: string; avatar: string | null; color: string; description: string | null; active: boolean;
  ownedAccounts: number; usedAccounts: number;
}

export function listPeople(db: DB, hh: number): Person[] {
  return all<Record<string, unknown>>(db, `
    SELECT p.*,
      (SELECT COUNT(*) FROM accounts a WHERE a.owner_person_id = p.id) AS owned_accounts,
      (SELECT COUNT(*) FROM account_users au WHERE au.person_id = p.id) AS used_accounts
    FROM people p WHERE p.household_id = ? ORDER BY p.active DESC, p.name`, hh,
  ).map((r) => ({
    id: r.id as number, name: r.name as string, avatar: r.avatar as string | null, color: r.color as string,
    description: r.description as string | null, active: bool(r.active),
    ownedAccounts: r.owned_accounts as number, usedAccounts: r.used_accounts as number,
  }));
}

function parse(input: unknown, current?: Record<string, unknown>) {
  const v = new V(input);
  const data = {
    name: v.string('name', { required: true, max: 60 }),
    avatar: v.string('avatar', { max: 8 }),
    color: v.color('color', (current?.color as string) ?? PALETTE[Math.floor(Math.random() * PALETTE.length)]),
    description: v.string('description', { max: 240 }),
    active: v.bool('active', current ? bool(current.active) : true),
  };
  v.done();
  return data;
}

export function createPerson(db: DB, hh: number, input: unknown): number {
  const d = parse(input);
  return run(db, 'INSERT INTO people (household_id, name, avatar, color, description, active) VALUES (?,?,?,?,?,?)',
    hh, d.name, d.avatar, d.color, d.description, d.active ? 1 : 0).lastInsertRowid;
}

export function updatePerson(db: DB, hh: number, id: number, input: unknown): void {
  const cur = owned(db, 'people', id, hh, 'Pessoa');
  const d = parse(input, cur);
  run(db, 'UPDATE people SET name=?, avatar=?, color=?, description=?, active=? WHERE id=?',
    d.name, d.avatar, d.color, d.description, d.active ? 1 : 0, id);
}

export function deletePerson(db: DB, hh: number, id: number): void {
  owned(db, 'people', id, hh, 'Pessoa');
  tx(db, () => guardDelete(() => run(db, 'DELETE FROM people WHERE id = ?', id),
    'Esta pessoa possui contas ou lançamentos vinculados. Desative-a para preservar o histórico.'));
}

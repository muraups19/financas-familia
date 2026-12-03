import { openDb, type DB } from '../server/db.ts';
import { register } from '../server/auth.ts';
import { get } from '../server/db.ts';

export function setup(): { db: DB; hh: number } {
  const db = openDb(':memory:');
  process.env.ALLOW_SIGNUP = 'true';
  const userId = register(db, { email: `t${Math.random()}@ex.com`, password: 'password123', name: 'Tester' });
  const hh = get<{ household_id: number }>(db, 'SELECT household_id FROM users WHERE id = ?', userId)!.household_id;
  return { db, hh };
}

export function categoryId(db: DB, hh: number, name: string): number {
  return get<{ id: number }>(db, 'SELECT id FROM categories WHERE household_id = ? AND name = ?', hh, name)!.id;
}

import { type DB, all, run } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { CATEGORY_KINDS, DEFAULT_CATEGORIES } from '../../shared/constants.ts';
import { owned, guardDelete, bool } from './common.ts';
import { BusinessError } from '../db.ts';

export interface Category { id: number; name: string; kind: 'income' | 'expense'; color: string; icon: string | null; active: boolean }

export function seedCategories(db: DB, hh: number): void {
  for (const c of DEFAULT_CATEGORIES) {
    run(db, 'INSERT INTO categories (household_id, name, kind, color, icon) VALUES (?,?,?,?,?)', hh, c.name, c.kind, c.color, c.icon);
  }
}

export function listCategories(db: DB, hh: number): Category[] {
  return all<Record<string, unknown>>(db, 'SELECT * FROM categories WHERE household_id = ? ORDER BY kind, name', hh)
    .map((r) => ({ id: r.id as number, name: r.name as string, kind: r.kind as Category['kind'], color: r.color as string, icon: r.icon as string | null, active: bool(r.active) }));
}

function parse(input: unknown, cur?: Record<string, unknown>) {
  const v = new V(input);
  const d = {
    name: v.string('name', { required: true, max: 50 }),
    kind: cur ? (cur.kind as 'income' | 'expense') : v.enumOf('kind', CATEGORY_KINDS, { required: true }),
    color: v.color('color', (cur?.color as string) ?? '#64748b'),
    icon: v.string('icon', { max: 8 }),
    active: v.bool('active', cur ? bool(cur.active) : true),
  };
  v.done();
  return d;
}

function unique<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message)) throw new BusinessError('Já existe uma categoria com esse nome.');
    throw e;
  }
}

export function createCategory(db: DB, hh: number, input: unknown): number {
  const d = parse(input);
  return unique(() => run(db, 'INSERT INTO categories (household_id, name, kind, color, icon, active) VALUES (?,?,?,?,?,?)',
    hh, d.name, d.kind, d.color, d.icon, d.active ? 1 : 0).lastInsertRowid);
}

export function updateCategory(db: DB, hh: number, id: number, input: unknown): void {
  const cur = owned(db, 'categories', id, hh, 'Categoria');
  const d = parse(input, cur);
  unique(() => run(db, 'UPDATE categories SET name=?, color=?, icon=?, active=? WHERE id=?', d.name, d.color, d.icon, d.active ? 1 : 0, id));
}

export function deleteCategory(db: DB, hh: number, id: number): void {
  owned(db, 'categories', id, hh, 'Categoria');
  guardDelete(() => run(db, 'DELETE FROM categories WHERE id = ?', id),
    'Esta categoria já foi usada em lançamentos. Desative-a para preservar o histórico.');
}

export function assertCategory(db: DB, hh: number, id: number | null, kind: 'income' | 'expense'): void {
  if (id === null) return;
  const c = owned<{ kind: string }>(db, 'categories', id, hh, 'Categoria');
  if (c.kind !== kind) throw new BusinessError(kind === 'income' ? 'Selecione uma categoria de receita.' : 'Selecione uma categoria de despesa.');
}

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

/**
 * Schema migrations. Append-only: never edit a released migration, add a new one.
 * Money columns are INTEGER cents. Dates are TEXT 'YYYY-MM-DD'.
 */
const MIGRATIONS: string[] = [
  /* 1 — core schema */ `
  CREATE TABLE households (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- People are family members; they are NOT necessarily app users.
  CREATE TABLE people (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    avatar TEXT,
    color TEXT NOT NULL DEFAULT '#2563eb',
    description TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_people_hh ON people(household_id);

  -- Ownership (owner_person_id) and usage (account_users) are independent relationships.
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    institution TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('checking','savings','digital_wallet','cash','investment','other')),
    owner_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    usage_mode TEXT NOT NULL DEFAULT 'none' CHECK (usage_mode IN ('exclusive','shared','none')),
    initial_balance INTEGER NOT NULL DEFAULT 0,
    initial_balance_date TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#2563eb',
    icon TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    -- reserved for future Open Finance integrations (provider + external id)
    external_provider TEXT,
    external_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_accounts_hh ON accounts(household_id);

  CREATE TABLE account_users (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
    PRIMARY KEY (account_id, person_id)
  );
  CREATE UNIQUE INDEX idx_account_users_default ON account_users(account_id) WHERE is_default = 1;

  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('income','expense')),
    color TEXT NOT NULL DEFAULT '#64748b',
    icon TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    UNIQUE (household_id, kind, name)
  );

  -- Recurrence series: occurrences are materialised as normal rows sharing series_id.
  CREATE TABLE series (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','yearly')),
    occurrences INTEGER NOT NULL CHECK (occurrences BETWEEN 1 AND 60),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE transfers (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('internal','between_people','expense_coverage','reimbursement','general')),
    from_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    to_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    amount INTEGER NOT NULL CHECK (amount > 0),
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    -- who sent/funded the money
    responsible_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    -- whose expenses this covers / who receives (optional)
    beneficiary_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','cancelled')),
    series_id INTEGER REFERENCES series(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (from_account_id <> to_account_id)
  );
  CREATE INDEX idx_transfers_hh_date ON transfers(household_id, date);

  CREATE TABLE credit_cards (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    institution TEXT NOT NULL,
    owner_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    default_user_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    credit_limit INTEGER NOT NULL CHECK (credit_limit >= 0),
    closing_day INTEGER NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
    due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
    color TEXT NOT NULL DEFAULT '#111827',
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE card_invoices (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES credit_cards(id) ON DELETE CASCADE,
    reference_month TEXT NOT NULL,
    closing_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    UNIQUE (card_id, reference_month)
  );

  CREATE TABLE card_purchases (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    card_id INTEGER NOT NULL REFERENCES credit_cards(id) ON DELETE RESTRICT,
    description TEXT NOT NULL,
    total_amount INTEGER NOT NULL CHECK (total_amount > 0),
    installments_count INTEGER NOT NULL CHECK (installments_count BETWEEN 1 AND 48),
    purchase_date TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
    responsible_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_purchases_card ON card_purchases(card_id);

  CREATE TABLE card_installments (
    id INTEGER PRIMARY KEY,
    purchase_id INTEGER NOT NULL REFERENCES card_purchases(id) ON DELETE CASCADE,
    invoice_id INTEGER NOT NULL REFERENCES card_invoices(id) ON DELETE RESTRICT,
    number INTEGER NOT NULL CHECK (number >= 1),
    amount INTEGER NOT NULL CHECK (amount > 0),
    UNIQUE (purchase_id, number)
  );
  CREATE INDEX idx_installments_invoice ON card_installments(invoice_id);

  -- Ledger rows that move money in a bank account.
  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('income','expense','transfer_out','transfer_in','card_payment')),
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    amount INTEGER NOT NULL CHECK (amount > 0),
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
    responsible_person_id INTEGER REFERENCES people(id) ON DELETE RESTRICT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','cancelled')),
    transfer_id INTEGER REFERENCES transfers(id) ON DELETE CASCADE,
    invoice_id INTEGER REFERENCES card_invoices(id) ON DELETE RESTRICT,
    series_id INTEGER REFERENCES series(id) ON DELETE SET NULL,
    external_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK ((kind IN ('transfer_out','transfer_in')) = (transfer_id IS NOT NULL)),
    CHECK ((kind = 'card_payment') = (invoice_id IS NOT NULL)),
    CHECK (kind IN ('income','expense') OR category_id IS NULL)
  );
  CREATE INDEX idx_tx_hh_date ON transactions(household_id, date);
  CREATE INDEX idx_tx_account ON transactions(account_id, date);
  CREATE INDEX idx_tx_transfer ON transactions(transfer_id);
  CREATE UNIQUE INDEX idx_tx_transfer_leg ON transactions(transfer_id, kind) WHERE transfer_id IS NOT NULL;

  -- Non-monetary settlement (debt forgiven / settled outside the app).
  CREATE TABLE settlement_adjustments (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    debtor_person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    creditor_person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    amount INTEGER NOT NULL CHECK (amount > 0),
    date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (debtor_person_id <> creditor_person_id)
  );

  /*
   * Unified economic flow view — the single source for income/expense reporting.
   * - Bank income/expense rows count on their own date.
   * - Credit card purchases count per installment on the invoice DUE date (cash basis).
   * - Transfers and card payments are NOT income/expense (they are listed for balances only).
   */
  CREATE VIEW v_flows AS
    SELECT t.household_id, 'tx' AS source, t.id AS ref_id, t.kind, t.account_id,
           NULL AS card_id, t.account_id AS via_account_id, t.date, t.amount,
           t.category_id, t.responsible_person_id AS person_id, t.status,
           t.description, a.owner_person_id AS funder_person_id
      FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.kind IN ('income','expense')
    UNION ALL
    SELECT p.household_id, 'installment', i.id, 'expense', NULL,
           p.card_id, c.account_id, inv.due_date, i.amount,
           p.category_id, p.responsible_person_id, p.status,
           p.description || CASE WHEN p.installments_count > 1 THEN ' (' || i.number || '/' || p.installments_count || ')' ELSE '' END,
           c.owner_person_id
      FROM card_installments i
      JOIN card_purchases p ON p.id = i.purchase_id
      JOIN card_invoices inv ON inv.id = i.invoice_id
      JOIN credit_cards c ON c.id = p.card_id;
  `,
];

export function openDb(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let version = row?.version ?? 0;
  if (!row) db.exec('INSERT INTO schema_version (version) VALUES (0)');
  for (; version < MIGRATIONS.length; version++) {
    tx(db, () => {
      db.exec(MIGRATIONS[version]);
      db.prepare('UPDATE schema_version SET version = ?').run(version + 1);
    });
  }
}

const depth = new WeakMap<DB, number>();

/** Runs fn atomically. Nested calls join the outer transaction. */
export function tx<T>(db: DB, fn: () => T): T {
  const d = depth.get(db) ?? 0;
  if (d > 0) {
    depth.set(db, d + 1);
    try { return fn(); } finally { depth.set(db, d); }
  }
  db.exec('BEGIN IMMEDIATE');
  depth.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth.set(db, 0);
  }
}

type Param = string | number | null | bigint;
export function all<T>(db: DB, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function get<T>(db: DB, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function run(db: DB, sql: string, ...params: Param[]): { lastInsertRowid: number; changes: number } {
  const r = db.prepare(sql).run(...params);
  return { lastInsertRowid: Number(r.lastInsertRowid), changes: Number(r.changes) };
}

export class NotFoundError extends Error {
  constructor(what = 'Registro') { super(`${what} não encontrado`); this.name = 'NotFoundError'; }
}
export class BusinessError extends Error {
  constructor(msg: string) { super(msg); this.name = 'BusinessError'; }
}

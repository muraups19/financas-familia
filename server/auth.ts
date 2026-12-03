import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { type DB, get, run, tx, BusinessError } from './db.ts';
import { V } from '../shared/validation.ts';
import { seedCategories } from './services/categories.ts';

const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, n, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: SCRYPT.r, p: SCRYPT.p });
  return timingSafeEqual(expected, actual);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(db: DB, userId: number): string {
  const token = randomBytes(32).toString('base64url');
  run(db, 'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', sha(token), userId, Date.now() + SESSION_DAYS * 86400_000);
  return token;
}

export interface SessionUser { id: number; householdId: number; email: string; name: string; householdName: string }

export function userFromToken(db: DB, token: string | undefined): SessionUser | null {
  if (!token) return null;
  const row = get<{ id: number; household_id: number; email: string; name: string; hname: string; expires_at: number }>(db, `
    SELECT u.id, u.household_id, u.email, u.name, h.name AS hname, s.expires_at FROM sessions s
    JOIN users u ON u.id = s.user_id JOIN households h ON h.id = u.household_id WHERE s.token_hash = ?`, sha(token));
  if (!row) return null;
  if (row.expires_at < Date.now()) { run(db, 'DELETE FROM sessions WHERE token_hash = ?', sha(token)); return null; }
  return { id: row.id, householdId: row.household_id, email: row.email, name: row.name, householdName: row.hname };
}

export function destroySession(db: DB, token: string | undefined): void {
  if (token) run(db, 'DELETE FROM sessions WHERE token_hash = ?', sha(token));
}

function parseCredentials(input: unknown, withName: boolean) {
  const v = new V(input);
  const email = v.string('email', { required: true, max: 120 });
  const password = v.string('password', { required: true, max: 200 });
  const name = withName ? v.string('name', { required: true, max: 60 }) : null;
  const householdName = withName ? v.string('householdName', { max: 60 }) : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) v.fail('email', 'E-mail inválido');
  if (withName && password && password.length < 8) v.fail('password', 'A senha deve ter ao menos 8 caracteres');
  v.done();
  return { email: email!.toLowerCase(), password: password!, name: name!, householdName };
}

export function signupAllowed(db: DB): boolean {
  if (process.env.ALLOW_SIGNUP === 'true') return true;
  return (get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM users')?.n ?? 0) === 0;
}

/** Creates a household + its first user. */
export function register(db: DB, input: unknown): number {
  if (!signupAllowed(db)) throw new BusinessError('Cadastro desativado. Peça a um membro da família para criar seu acesso.');
  const d = parseCredentials(input, true);
  return tx(db, () => {
    if (get(db, 'SELECT 1 FROM users WHERE email = ?', d.email)) throw new BusinessError('Este e-mail já está cadastrado.');
    const hh = run(db, 'INSERT INTO households (name) VALUES (?)', d.householdName || `Família de ${d.name.split(' ')[0]}`).lastInsertRowid;
    seedCategories(db, hh);
    return run(db, 'INSERT INTO users (household_id, email, name, password_hash) VALUES (?,?,?,?)', hh, d.email, d.name, hashPassword(d.password)).lastInsertRowid;
  });
}

/** An existing user adds another login to the same household. */
export function addMember(db: DB, householdId: number, input: unknown): number {
  const d = parseCredentials(input, true);
  if (get(db, 'SELECT 1 FROM users WHERE email = ?', d.email)) throw new BusinessError('Este e-mail já está cadastrado.');
  return run(db, 'INSERT INTO users (household_id, email, name, password_hash) VALUES (?,?,?,?)', householdId, d.email, d.name, hashPassword(d.password)).lastInsertRowid;
}

export function login(db: DB, input: unknown): number {
  const d = parseCredentials(input, false);
  const u = get<{ id: number; password_hash: string }>(db, 'SELECT id, password_hash FROM users WHERE email = ?', d.email);
  // Always run a hash to keep timing similar for unknown emails
  const ok = u ? verifyPassword(d.password, u.password_hash) : (verifyPassword(d.password, DUMMY), false);
  if (!u || !ok) throw new BusinessError('E-mail ou senha incorretos.');
  return u.id;
}
const DUMMY = hashPassword('dummy-password-for-timing');

export function changePassword(db: DB, userId: number, input: unknown): void {
  const v = new V(input);
  const current = v.string('currentPassword', { required: true });
  const next = v.string('newPassword', { required: true, min: 8, max: 200 });
  v.done();
  const u = get<{ password_hash: string }>(db, 'SELECT password_hash FROM users WHERE id = ?', userId)!;
  if (!verifyPassword(current!, u.password_hash)) throw new BusinessError('Senha atual incorreta.');
  tx(db, () => {
    run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next!), userId);
  });
}

/** Simple in-memory brute-force protection for login. */
const attempts = new Map<string, { count: number; until: number }>();
export function checkRateLimit(key: string): void {
  const now = Date.now();
  const a = attempts.get(key);
  if (a && a.until > now && a.count >= 10) throw new BusinessError('Muitas tentativas. Aguarde alguns minutos.');
}
export function recordFailure(key: string): void {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) attempts.set(key, { count: 1, until: now + 15 * 60_000 });
  else a.count++;
}
export function clearFailures(key: string): void { attempts.delete(key); }

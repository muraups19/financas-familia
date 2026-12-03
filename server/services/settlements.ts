import { type DB, all, run, BusinessError } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { owned } from './common.ts';

/**
 * "Who owes whom?" — derived, never stored (except manual adjustments).
 *
 * Funding rules (each money movement is counted at most once):
 *  1. Expense made by person P paid from an account/card OWNED by O (O ≠ P)
 *     → O funded P's expense: P owes O.
 *  2. Expense-coverage transfer from funder F (responsible) for beneficiary B into an account
 *     NOT owned by F → F's money moved to B's side: B owes F.
 *     When the destination account is owned by F (e.g. Grasielli refilling her own Bradesco account
 *     used by her mother) the transfer is informational only: the funding was already captured
 *     by rule 1 on the mother's expenses, so it is not counted twice.
 *  3. Reimbursement transfers (payer = responsible, receiver = beneficiary) settle debts.
 *  4. Manual settlement adjustments (debt forgiven / paid outside the app) settle debts.
 * Internal transfers never become income or expense.
 */
export interface SettlementFilters { from?: string | null; to?: string | null }

function range(alias: string, f: SettlementFilters, params: (string | number)[]): string {
  let s = '';
  if (f.from) { s += ` AND ${alias}.date >= ?`; params.push(f.from); }
  if (f.to) { s += ` AND ${alias}.date <= ?`; params.push(f.to); }
  return s;
}

export function settlements(db: DB, hh: number, f: SettlementFilters) {
  // Rule 1 — expenses on other people's accounts/cards
  const p1: (string | number)[] = [hh];
  const funded = all<{ debtor: number; creditor: number; amount: number }>(db, `
    SELECT f.person_id AS debtor, f.funder_person_id AS creditor, SUM(f.amount) AS amount
    FROM v_flows f WHERE f.household_id = ? AND f.kind = 'expense' AND f.status = 'confirmed'
      AND f.person_id IS NOT NULL AND f.funder_person_id IS NOT NULL AND f.person_id <> f.funder_person_id ${range('f', f, p1)}
    GROUP BY debtor, creditor`, ...p1);

  // Rule 2 — coverage transfers
  const p2: (string | number)[] = [hh];
  const coverage = all<{ id: number; funder: number | null; beneficiary: number; amount: number; date: string; to_owner: number | null; description: string; from_account_id: number; to_account_id: number }>(db, `
    SELECT t.id, t.responsible_person_id AS funder, t.beneficiary_person_id AS beneficiary, t.amount, t.date, t.description,
           t.from_account_id, t.to_account_id, ta.owner_person_id AS to_owner
    FROM transfers t JOIN accounts ta ON ta.id = t.to_account_id
    WHERE t.household_id = ? AND t.purpose = 'expense_coverage' AND t.status = 'confirmed' ${range('t', f, p2)}
    ORDER BY t.date DESC`, ...p2);

  // Rule 3 — reimbursements
  const p3: (string | number)[] = [hh];
  const reimbursements = all<{ id: number; debtor: number; creditor: number; amount: number; date: string; description: string }>(db, `
    SELECT t.id, t.responsible_person_id AS debtor, t.beneficiary_person_id AS creditor, t.amount, t.date, t.description
    FROM transfers t WHERE t.household_id = ? AND t.purpose = 'reimbursement' AND t.status = 'confirmed' ${range('t', f, p3)}
    ORDER BY t.date DESC`, ...p3);

  // Rule 4 — adjustments
  const p4: (string | number)[] = [hh];
  const adjustments = all<{ id: number; debtor: number; creditor: number; amount: number; date: string; notes: string | null }>(db, `
    SELECT s.id, s.debtor_person_id AS debtor, s.creditor_person_id AS creditor, s.amount, s.date, s.notes
    FROM settlement_adjustments s WHERE s.household_id = ? ${range('s', f, p4)} ORDER BY s.date DESC`, ...p4);

  // Aggregate per unordered pair
  type Pair = { a: number; b: number; aFundedB: number; bFundedA: number; aSettledToB: number; bSettledToA: number };
  const pairs = new Map<string, Pair>();
  const pair = (x: number, y: number): [Pair, boolean] => {
    const [a, b] = x < y ? [x, y] : [y, x];
    const k = `${a}:${b}`;
    if (!pairs.has(k)) pairs.set(k, { a, b, aFundedB: 0, bFundedA: 0, aSettledToB: 0, bSettledToA: 0 });
    return [pairs.get(k)!, x === a];
  };
  const addFunding = (creditor: number, debtor: number, amount: number) => {
    const [p, creditorIsA] = pair(creditor, debtor);
    if (creditorIsA) p.aFundedB += amount; else p.bFundedA += amount;
  };
  const addSettlement = (debtor: number, creditor: number, amount: number) => {
    const [p, debtorIsA] = pair(debtor, creditor);
    if (debtorIsA) p.aSettledToB += amount; else p.bSettledToA += amount;
  };
  for (const r of funded) addFunding(r.creditor, r.debtor, r.amount);
  const coverageCounted = coverage.map((c) => {
    const counted = c.funder !== null && c.to_owner !== c.funder && c.funder !== c.beneficiary;
    if (counted) addFunding(c.funder!, c.beneficiary, c.amount);
    return { ...c, counted };
  });
  for (const r of reimbursements) if (r.debtor && r.creditor && r.debtor !== r.creditor) addSettlement(r.debtor, r.creditor, r.amount);
  for (const r of adjustments) addSettlement(r.debtor, r.creditor, r.amount);

  const pairList = [...pairs.values()].map((p) => {
    // positive => b owes a
    const bOwesA = p.aFundedB - p.bSettledToA;
    const aOwesB = p.bFundedA - p.aSettledToB;
    const net = bOwesA - aOwesB;
    return {
      ...p,
      settled: Math.min(p.aFundedB, p.bSettledToA) + Math.min(p.bFundedA, p.aSettledToB),
      debtor: net > 0 ? p.b : net < 0 ? p.a : null,
      creditor: net > 0 ? p.a : net < 0 ? p.b : null,
      outstanding: Math.abs(net),
    };
  }).sort((x, y) => y.outstanding - x.outstanding);

  // Per-person summary
  const p5: (string | number)[] = [hh];
  const spent = all<{ person: number; total: number; own: number; others: number; nofunder: number }>(db, `
    SELECT f.person_id AS person, SUM(f.amount) AS total,
      SUM(CASE WHEN f.funder_person_id = f.person_id THEN f.amount ELSE 0 END) AS own,
      SUM(CASE WHEN f.funder_person_id IS NOT NULL AND f.funder_person_id <> f.person_id THEN f.amount ELSE 0 END) AS others,
      SUM(CASE WHEN f.funder_person_id IS NULL THEN f.amount ELSE 0 END) AS nofunder
    FROM v_flows f WHERE f.household_id = ? AND f.kind = 'expense' AND f.status = 'confirmed' AND f.person_id IS NOT NULL ${range('f', f, p5)}
    GROUP BY f.person_id`, ...p5);
  const people = all<{ id: number }>(db, 'SELECT id FROM people WHERE household_id = ?', hh).map(({ id }) => {
    const s = spent.find((x) => x.person === id);
    const fundedForOthers = funded.filter((x) => x.creditor === id).reduce((a, x) => a + x.amount, 0)
      + coverageCounted.filter((c) => c.counted && c.funder === id).reduce((a, c) => a + c.amount, 0);
    const coverageSent = coverage.filter((c) => c.funder === id).reduce((a, c) => a + c.amount, 0);
    const coverageReceived = coverage.filter((c) => c.beneficiary === id).reduce((a, c) => a + c.amount, 0);
    const owes = pairList.filter((p) => p.debtor === id).reduce((a, p) => a + p.outstanding, 0);
    const owed = pairList.filter((p) => p.creditor === id).reduce((a, p) => a + p.outstanding, 0);
    return {
      personId: id, spent: s?.total ?? 0, spentOwnMoney: s?.own ?? 0, spentOthersMoney: s?.others ?? 0, spentNoFunder: s?.nofunder ?? 0,
      fundedForOthers, coverageSent, coverageReceived, owes, owed, net: owed - owes,
    };
  }).filter((p) => p.spent || p.fundedForOthers || p.coverageSent || p.coverageReceived || p.owes || p.owed);

  // Expense detail: who spent / account used / who owns (funded) it
  const p6: (string | number)[] = [hh];
  const details = all<Record<string, unknown>>(db, `
    SELECT f.source, f.ref_id, f.date, f.description, f.amount, f.person_id, f.funder_person_id, f.via_account_id, f.card_id
    FROM v_flows f WHERE f.household_id = ? AND f.kind = 'expense' AND f.status = 'confirmed'
      AND f.person_id IS NOT NULL AND f.funder_person_id IS NOT NULL AND f.person_id <> f.funder_person_id ${range('f', f, p6)}
    ORDER BY f.date DESC LIMIT 300`, ...p6).map((r) => ({
    source: r.source, id: r.ref_id, date: r.date, description: r.description, amount: r.amount,
    personId: r.person_id, funderPersonId: r.funder_person_id, accountId: r.via_account_id, cardId: r.card_id,
  }));

  return {
    pairs: pairList,
    people,
    coverage: coverageCounted.map((c) => ({ id: c.id, funderPersonId: c.funder, beneficiaryPersonId: c.beneficiary, amount: c.amount, date: c.date, description: c.description, fromAccountId: c.from_account_id, toAccountId: c.to_account_id, countedAsFunding: c.counted })),
    reimbursements,
    adjustments,
    details,
  };
}

export function createAdjustment(db: DB, hh: number, input: unknown): number {
  const v = new V(input);
  const debtor = v.id('debtorPersonId', { required: true })!;
  const creditor = v.id('creditorPersonId', { required: true })!;
  const amount = v.cents('amount', { required: true, positive: true })!;
  const date = v.date('date', { required: true })!;
  const notes = v.string('notes', { max: 500 });
  if (debtor && debtor === creditor) v.fail('creditorPersonId', 'Escolha pessoas diferentes');
  v.done();
  owned(db, 'people', debtor, hh, 'Pessoa');
  owned(db, 'people', creditor, hh, 'Pessoa');
  const current = settlements(db, hh, {}).pairs.find((p) => p.debtor === debtor && p.creditor === creditor);
  if (!current || amount > current.outstanding) throw new BusinessError('O valor excede o saldo em aberto entre essas pessoas.');
  return run(db, 'INSERT INTO settlement_adjustments (household_id, debtor_person_id, creditor_person_id, amount, date, notes) VALUES (?,?,?,?,?,?)',
    hh, debtor, creditor, amount, date, notes).lastInsertRowid;
}

export function deleteAdjustment(db: DB, hh: number, id: number): void {
  owned(db, 'settlement_adjustments', id, hh, 'Acerto');
  run(db, 'DELETE FROM settlement_adjustments WHERE id = ?', id);
}

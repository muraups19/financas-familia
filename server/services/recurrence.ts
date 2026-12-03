import { type DB, run } from '../db.ts';
import { V } from '../../shared/validation.ts';
import { RECURRENCE_FREQUENCIES, MAX_RECURRENCE, type RecurrenceFrequency } from '../../shared/constants.ts';
import { addDays, addMonths, todayISO } from '../../shared/dates.ts';

export interface Recurrence { frequency: RecurrenceFrequency; occurrences: number }

export function parseRecurrence(input: unknown): Recurrence | null {
  if (!input || typeof input !== 'object') return null;
  const v = new V(input);
  const frequency = v.enumOf('frequency', RECURRENCE_FREQUENCIES, { required: true });
  const occurrences = v.int('occurrences', { required: true, min: 2, max: MAX_RECURRENCE });
  v.done();
  return { frequency: frequency!, occurrences: occurrences! };
}

export function occurrenceDates(start: string, r: Recurrence): string[] {
  const { d } = { d: Number(start.slice(8, 10)) };
  return Array.from({ length: r.occurrences }, (_, i) => {
    if (r.frequency === 'weekly') return addDays(start, 7 * i);
    if (r.frequency === 'monthly') return addMonths(start, i, d);
    return addMonths(start, 12 * i, d);
  });
}

/** Future occurrences start as pending; past/today ones inherit the chosen status. */
export function occurrenceStatus(base: string, date: string, index: number): string {
  if (index === 0 || base === 'cancelled') return base;
  return date > todayISO() ? 'pending' : base;
}

export function createSeries(db: DB, hh: number, r: Recurrence): number {
  return run(db, 'INSERT INTO series (household_id, frequency, occurrences) VALUES (?,?,?)', hh, r.frequency, r.occurrences).lastInsertRowid;
}

export const SCOPES = ['one', 'future'] as const;
export type Scope = (typeof SCOPES)[number];

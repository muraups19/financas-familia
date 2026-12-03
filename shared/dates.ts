/** Dates are plain ISO calendar dates (YYYY-MM-DD) — no time zones involved. */
export type ISODate = string;

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidISODate(s: unknown): s is ISODate {
  if (typeof s !== 'string' || !ISO_DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

export function makeDate(year: number, month1: number, day: number): ISODate {
  // normalise month overflow
  const y = year + Math.floor((month1 - 1) / 12);
  const m = ((((month1 - 1) % 12) + 12) % 12) + 1;
  const d = Math.min(day, daysInMonth(y, m));
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parts(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}

/** Adds months keeping the original day (clamped to month length). */
export function addMonths(date: ISODate, n: number, day?: number): ISODate {
  const { y, m, d } = parts(date);
  return makeDate(y, m + n, day ?? d);
}

export function addDays(date: ISODate, n: number): ISODate {
  const { y, m, d } = parts(date);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function todayISO(): ISODate {
  const now = new Date();
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function monthKey(date: ISODate): string {
  return date.slice(0, 7);
}

export function monthStart(date: ISODate): ISODate {
  return date.slice(0, 7) + '-01';
}

export function monthEnd(date: ISODate): ISODate {
  const { y, m } = parts(date);
  return makeDate(y, m, 31);
}

/** Inclusive list of YYYY-MM keys between two dates. */
export function monthsBetween(from: ISODate, to: ISODate): string[] {
  const out: string[] = [];
  let cur = monthStart(from);
  const end = monthKey(to);
  while (monthKey(cur) <= end && out.length < 600) {
    out.push(monthKey(cur));
    cur = addMonths(cur, 1, 1);
  }
  return out;
}

const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function monthLabel(key: string, long = false): string {
  const [y, m] = key.split('-').map(Number);
  if (!long) return `${MONTHS_SHORT[m - 1]}/${String(y).slice(2)}`;
  const name = MONTHS_LONG[m - 1];
  return `${name[0].toUpperCase()}${name.slice(1)} de ${y}`;
}

export function monthName(m1: number, long = true): string {
  return long ? MONTHS_LONG[m1 - 1] : MONTHS_SHORT[m1 - 1];
}

export function formatDate(date: ISODate): string {
  const { y, m, d } = parts(date);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

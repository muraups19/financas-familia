/**
 * Minimal, dependency-free input validation shared by client and server.
 * Each validator returns a cleaned value or collects field errors.
 */
import { isValidISODate } from './dates.ts';
import { parseMoney } from './money.ts';

export class ValidationError extends Error {
  fields: Record<string, string>;
  constructor(fields: Record<string, string>) {
    super(Object.values(fields)[0] ?? 'Dados inválidos');
    this.name = 'ValidationError';
    this.fields = fields;
  }
}

type Raw = Record<string, unknown>;

export class V {
  errors: Record<string, string> = {};
  private raw: Raw;
  constructor(raw: unknown) {
    this.raw = raw && typeof raw === 'object' ? (raw as Raw) : {};
  }
  has(key: string): boolean {
    return this.raw[key] !== undefined;
  }
  fail(key: string, msg: string): void {
    if (!this.errors[key]) this.errors[key] = msg;
  }
  string(key: string, opts: { required?: boolean; max?: number; min?: number } = {}): string | null {
    const v = this.raw[key];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
      if (opts.required) this.fail(key, 'Campo obrigatório');
      return null;
    }
    if (typeof v !== 'string') { this.fail(key, 'Texto inválido'); return null; }
    const s = v.trim();
    if (opts.max && s.length > opts.max) this.fail(key, `Máximo de ${opts.max} caracteres`);
    if (opts.min && s.length < opts.min) this.fail(key, `Mínimo de ${opts.min} caracteres`);
    return s;
  }
  enumOf<T extends string>(key: string, values: readonly T[], opts: { required?: boolean; fallback?: T } = {}): T | null {
    const v = this.raw[key];
    if (v === undefined || v === null || v === '') {
      if (opts.fallback) return opts.fallback;
      if (opts.required) this.fail(key, 'Campo obrigatório');
      return null;
    }
    if (typeof v !== 'string' || !values.includes(v as T)) { this.fail(key, 'Opção inválida'); return null; }
    return v as T;
  }
  id(key: string, opts: { required?: boolean } = {}): number | null {
    const v = this.raw[key];
    if (v === undefined || v === null || v === '') {
      if (opts.required) this.fail(key, 'Campo obrigatório');
      return null;
    }
    const n = typeof v === 'string' ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) { this.fail(key, 'Identificador inválido'); return null; }
    return n;
  }
  ids(key: string): number[] {
    const v = this.raw[key];
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || !v.every((x) => Number.isInteger(x) && x > 0)) { this.fail(key, 'Lista inválida'); return []; }
    return [...new Set(v as number[])];
  }
  int(key: string, opts: { required?: boolean; min?: number; max?: number; fallback?: number } = {}): number | null {
    const v = this.raw[key];
    if (v === undefined || v === null || v === '') {
      if (opts.fallback !== undefined) return opts.fallback;
      if (opts.required) this.fail(key, 'Campo obrigatório');
      return null;
    }
    const n = typeof v === 'string' ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isInteger(n)) { this.fail(key, 'Número inteiro inválido'); return null; }
    if (opts.min !== undefined && n < opts.min) this.fail(key, `Mínimo ${opts.min}`);
    if (opts.max !== undefined && n > opts.max) this.fail(key, `Máximo ${opts.max}`);
    return n;
  }
  /** Money in integer cents. Accepts integer cents (number) only — clients convert before sending. */
  cents(key: string, opts: { required?: boolean; positive?: boolean; allowNegative?: boolean; fallback?: number } = {}): number | null {
    const v = this.raw[key];
    if (v === undefined || v === null || v === '') {
      if (opts.fallback !== undefined) return opts.fallback;
      if (opts.required) this.fail(key, 'Informe um valor');
      return null;
    }
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) { this.fail(key, 'Valor inválido'); return null; }
    if (opts.positive && v <= 0) this.fail(key, 'O valor deve ser maior que zero');
    if (!opts.positive && !opts.allowNegative && v < 0) this.fail(key, 'O valor não pode ser negativo');
    if (Math.abs(v) > 1e13) this.fail(key, 'Valor muito alto');
    return v;
  }
  date(key: string, opts: { required?: boolean } = {}): string | null {
    const v = this.raw[key];
    if (v === undefined || v === null || v === '') {
      if (opts.required) this.fail(key, 'Informe uma data');
      return null;
    }
    if (!isValidISODate(v)) { this.fail(key, 'Data inválida'); return null; }
    return v;
  }
  bool(key: string, fallback: boolean): boolean {
    const v = this.raw[key];
    if (v === undefined || v === null) return fallback;
    if (typeof v !== 'boolean') { this.fail(key, 'Valor inválido'); return fallback; }
    return v;
  }
  color(key: string, fallback: string): string {
    const v = this.raw[key];
    if (v === undefined || v === null || v === '') return fallback;
    if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) { this.fail(key, 'Cor inválida'); return fallback; }
    return v.toLowerCase();
  }
  done(): void {
    if (Object.keys(this.errors).length) throw new ValidationError(this.errors);
  }
}

/** Client helper: parse a money text field into cents or return an error message. */
export function moneyField(text: string, { positive = true, allowNegative = false } = {}): { cents: number | null; error?: string } {
  if (!text.trim()) return { cents: null, error: 'Informe um valor' };
  const c = parseMoney(text);
  if (c === null) return { cents: null, error: 'Valor inválido' };
  if (positive && c <= 0) return { cents: null, error: 'O valor deve ser maior que zero' };
  if (!allowNegative && c < 0) return { cents: null, error: 'O valor não pode ser negativo' };
  return { cents: c };
}

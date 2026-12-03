/**
 * All monetary values are stored and computed as integer cents.
 * Never use floating point for financial arithmetic.
 */
export type Cents = number;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: Cents): string {
  return brl.format(cents / 100);
}

/** Compact form for chart axes: R$ 12,5 mil */
export function formatBRLCompact(cents: Cents): string {
  const v = cents / 100;
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (abs >= 1_000) return `R$ ${(v / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return `R$ ${v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
}

/**
 * Parses user-typed amounts ("1.234,56", "1234.56", "R$ 50") into cents.
 * Returns null when the input is not a valid amount.
 */
export function parseMoney(input: string | number): Cents | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? Math.round(input * 100) : null;
  }
  let s = input.replace(/R\$|\s/g, '').trim();
  if (!s) return null;
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma && lastComma !== -1) {
    s = s.replace(/,/g, '');
  } else if (lastDot !== -1 && lastComma === -1) {
    // "1.234" (pt-BR thousands) vs "12.5" (decimal): treat 3 trailing digits as thousands
    const parts = s.split('.');
    if (parts.length > 2 || (parts[1]?.length === 3)) s = s.replace(/\./g, '');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [int, dec = ''] = s.split('.');
  const cents = Number(int) * 100 + Number(dec.padEnd(2, '0'));
  return neg ? -cents : cents;
}

/** Splits a total into n installments; the remainder cents go to the first installment. */
export function splitInstallments(total: Cents, n: number): Cents[] {
  const base = Math.floor(total / n);
  const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => (i === 0 ? base + rest : base));
}

export function centsToInput(cents: Cents): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

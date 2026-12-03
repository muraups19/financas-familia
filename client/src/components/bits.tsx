import { useState } from 'react';
import { useStore } from '../lib/store.tsx';
import { Icon } from './Icon.tsx';
import { Badge, IconButton } from './ui.tsx';
import type { Account, Card, Category } from '../lib/types.ts';
import { addMonths, monthEnd, monthLabel, monthStart, todayISO } from '../../../shared/dates.ts';
import { TX_STATUS_LABELS, type TxStatus } from '../../../shared/constants.ts';
import { centsToInput } from '../../../shared/money.ts';

export function AccountChip({ account, card }: { account?: Account | null; card?: Card | null }) {
  if (card) return <span className="acct-chip"><span className="acct-dot" style={{ background: card.color }} /><Icon name="card" size={14} />{card.name}</span>;
  if (!account) return <span className="muted">—</span>;
  return <span className="acct-chip" title={`${account.institution} · ${account.name}`}><span className="acct-dot" style={{ background: account.color }} />{account.institution} <span className="muted">· {account.name}</span></span>;
}

export function CategoryChip({ category }: { category?: Category | null }) {
  if (!category) return <span className="muted">Sem categoria</span>;
  return <span className="cat-chip"><span className="cat-emoji" style={{ background: category.color + '22' }}>{category.icon ?? '•'}</span>{category.name}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === 'confirmed' ? 'success' : status === 'pending' ? 'warning' : 'neutral';
  return <Badge tone={tone}>{TX_STATUS_LABELS[status as TxStatus] ?? status}</Badge>;
}

export function PersonSelect({ id, value, onChange, emptyLabel = 'Sem pessoa', includeInactive, className = 'input' }:
  { id?: string; value: number | null; onChange: (v: number | null) => void; emptyLabel?: string; includeInactive?: boolean; className?: string }) {
  const { people } = useStore();
  const list = people.filter((p) => p.active || includeInactive || p.id === value);
  return (
    <select id={id} className={className} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{emptyLabel}</option>
      {list.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (inativa)'}</option>)}
    </select>
  );
}

export function AccountSelect({ id, value, onChange, emptyLabel, className = 'input', exclude }:
  { id?: string; value: number | null; onChange: (v: number | null) => void; emptyLabel?: string; className?: string; exclude?: number | null }) {
  const { accounts } = useStore();
  const list = accounts.filter((a) => (a.active || a.id === value) && a.id !== exclude);
  return (
    <select id={id} className={className} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {emptyLabel === undefined && value === null && <option value="" disabled>Selecione…</option>}
      {list.map((a) => <option key={a.id} value={a.id}>{a.institution} · {a.name}</option>)}
    </select>
  );
}

export function CategorySelect({ id, kind, value, onChange, emptyLabel = 'Sem categoria', className = 'input' }:
  { id?: string; kind?: 'income' | 'expense'; value: number | null; onChange: (v: number | null) => void; emptyLabel?: string; className?: string }) {
  const { categories } = useStore();
  const list = categories.filter((c) => (!kind || c.kind === kind) && (c.active || c.id === value));
  const group = (k: 'income' | 'expense') => list.filter((c) => c.kind === k).map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>);
  return (
    <select id={id} className={className} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{emptyLabel}</option>
      {kind ? group(kind) : <><optgroup label="Despesas">{group('expense')}</optgroup><optgroup label="Receitas">{group('income')}</optgroup></>}
    </select>
  );
}

export function MoneyInput({ id, value, onChange, large, placeholder = '0,00' }: { id?: string; value: string; onChange: (v: string) => void; large?: boolean; placeholder?: string }) {
  return (
    <input id={id} className={`input input-money ${large ? 'input-lg' : ''}`} inputMode="decimal" autoComplete="off" placeholder={placeholder}
      value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.,-]/g, ''))} />
  );
}
export const toInput = (cents: number | null | undefined) => (cents == null ? '' : centsToInput(cents));

/* ---------------- period picker ---------------- */
export type PeriodMode = 'month' | 'year' | 'custom';
export interface Period { mode: PeriodMode; from: string; to: string }

export function currentMonthPeriod(): Period {
  const t = todayISO();
  return { mode: 'month', from: monthStart(t), to: monthEnd(t) };
}

export function usePeriod(initial?: Period): [Period, (p: Period) => void] {
  const [p, set] = useState<Period>(initial ?? currentMonthPeriod());
  return [p, set];
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const shift = (n: number) => {
    if (value.mode === 'month') {
      const f = addMonths(value.from, n, 1);
      onChange({ mode: 'month', from: f, to: monthEnd(f) });
    } else if (value.mode === 'year') {
      const y = Number(value.from.slice(0, 4)) + n;
      onChange({ mode: 'year', from: `${y}-01-01`, to: `${y}-12-31` });
    }
  };
  const setMode = (mode: PeriodMode) => {
    const t = value.from;
    if (mode === 'month') onChange({ mode, from: monthStart(t), to: monthEnd(t) });
    if (mode === 'year') onChange({ mode, from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31` });
    if (mode === 'custom') onChange({ ...value, mode });
  };
  return (
    <>
      <select className="input input-sm" aria-label="Tipo de período" value={value.mode} onChange={(e) => setMode(e.target.value as PeriodMode)} style={{ minWidth: 104 }}>
        <option value="month">Mês</option><option value="year">Ano</option><option value="custom">Período</option>
      </select>
      {value.mode === 'custom' ? (
        <span className="row" style={{ gap: 6 }}>
          <input type="date" className="input input-sm" aria-label="Data inicial" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
          <span className="muted">até</span>
          <input type="date" className="input input-sm" aria-label="Data final" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
        </span>
      ) : (
        <span className="period">
          <IconButton icon="chevronLeft" label="Anterior" onClick={() => shift(-1)} />
          <span className="period-label">{value.mode === 'month' ? monthLabel(value.from.slice(0, 7), true) : value.from.slice(0, 4)}</span>
          <IconButton icon="chevronRight" label="Próximo" onClick={() => shift(1)} />
        </span>
      )}
    </>
  );
}

export function initials(s: string): string {
  return s.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

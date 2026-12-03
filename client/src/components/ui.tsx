import { useEffect, useId, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react';
import { Icon } from './Icon.tsx';
import type { Person } from '../lib/types.ts';
import { formatBRL } from '../../../shared/money.ts';

export function Button({ variant = 'secondary', size, icon, loading, children, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm'; icon?: string; loading?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || loading} className={`btn btn-${variant} ${size ? 'btn-' + size : ''} ${className}`}>
      {loading ? <span className="spinner sm" /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 18} /> : null}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ icon, label, onClick, className = '' }: { icon: string; label: string; onClick?: () => void; className?: string }) {
  return <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} onClick={onClick}><Icon name={icon} size={18} /></button>;
}

export function Money({ cents, sign, className = '', hideZero }: { cents: number; sign?: 'income' | 'expense' | 'auto'; className?: string; hideZero?: boolean }) {
  if (hideZero && cents === 0) return <span className="muted">—</span>;
  let cls = '';
  let prefix = '';
  if (sign === 'income') { cls = 'pos'; prefix = '+ '; }
  if (sign === 'expense') { cls = 'neg'; prefix = '− '; }
  if (sign === 'auto') cls = cents < 0 ? 'neg' : cents > 0 ? 'pos' : '';
  return <span className={`money ${cls} ${className}`}>{prefix}{formatBRL(sign === 'income' || sign === 'expense' ? Math.abs(cents) : cents)}</span>;
}

export function Avatar({ person, size = 28 }: { person?: Pick<Person, 'name' | 'color' | 'avatar'> | null; size?: number }) {
  if (!person) return <span className="avatar avatar-empty" style={{ width: size, height: size, fontSize: size * 0.42 }} title="Sem pessoa">?</span>;
  const initials = person.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className="avatar" title={person.name} style={{ width: size, height: size, background: person.color, fontSize: size * (person.avatar ? 0.55 : 0.4) }}>
      {person.avatar || initials}
    </span>
  );
}

export function PersonChip({ person, empty = 'Sem pessoa' }: { person?: Person | null; empty?: string }) {
  return <span className="person-chip"><Avatar person={person} size={20} /><span>{person?.name ?? empty}</span></span>;
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Spinner({ label = 'Carregando…' }: { label?: string }) {
  return <div className="loading" role="status"><span className="spinner" /><span>{label}</span></div>;
}

export function Empty({ icon = 'info', title, text, action }: { icon?: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={26} /></div>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <Icon name="info" /><span>{message}</span>
      {onRetry && <Button size="sm" onClick={onRetry}>Tentar novamente</Button>}
    </div>
  );
}

export function Card({ title, action, children, className = '', pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${pad ? '' : 'card-flush'} ${className}`}>
      {(title || action) && <header className="card-head"><h3>{title}</h3>{action}</header>}
      {children}
    </section>
  );
}

/** Side panel on desktop, bottom sheet on phones. */
export function Sheet({ open, title, onClose, children, footer, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.sheet-close)');
    first?.focus({ preventScroll: true });
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('no-scroll'); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet ${wide ? 'sheet-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet-grabber" />
        <header className="sheet-head">
          <h2>{title}</h2>
          <IconButton icon="x" label="Fechar" onClick={onClose} className="sheet-close" />
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Confirm({ open, title, text, confirmLabel = 'Confirmar', danger, onConfirm, onClose, children }:
  { open: boolean; title: string; text?: string; confirmLabel?: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  return (
    <div className="sheet-backdrop center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {text && <p>{text}</p>}
        {children}
        <div className="dialog-actions">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}

export function Field({ label, error, hint, children, full }: { label: string; error?: string; hint?: ReactNode; children: (id: string) => ReactNode; full?: boolean }) {
  const id = useId();
  return (
    <div className={`field ${error ? 'has-error' : ''} ${full ? 'full' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' }) {
  return (
    <div className={`segmented ${size ? 'segmented-sm' : ''}`} role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={value === o.value ? 'active' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'pos' | 'neg' | 'accent'; icon?: string }) {
  return (
    <div className={`stat ${tone ? 'stat-' + tone : ''}`}>
      <div className="stat-label">{icon && <span className="stat-icon"><Icon name={icon} size={16} /></span>}{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

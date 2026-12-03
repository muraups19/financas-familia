import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatBRL, formatBRLCompact } from '../../../shared/money.ts';
import { monthLabel } from '../../../shared/dates.ts';

/* Chart colors are CSS variables (see styles.css: --viz-*) so light/dark are both selected values. */

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceMax(v: number): number {
  if (v <= 0) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * exp;
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(x, 90), width - 90);
  return <div className="viz-tooltip" style={{ left, top: y }}>{children}</div>;
}

export interface Series { key: string; label: string; color: string; values: number[] }

/** Grouped bars per month (e.g. income vs expense). Single y axis starting at zero. */
export function BarChart({ months, series, height = 240, label }: { months: string[]; series: Series[]; height?: number; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 56, r: 8, t: 12, b: 26 };
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const slot = innerW / Math.max(1, months.length);
  const gap = 2;
  const barW = Math.max(3, Math.min(22, (slot * 0.7 - gap * (series.length - 1)) / series.length));
  const groupW = barW * series.length + gap * (series.length - 1);
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const labelEvery = Math.ceil(months.length / Math.max(1, Math.floor(innerW / 48)));
  return (
    <div className="viz" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="viz-grid" />
            <text x={pad.l - 8} y={y(t)} className="viz-axis" textAnchor="end" dominantBaseline="middle">{formatBRLCompact(t)}</text>
          </g>
        ))}
        {months.map((m, i) => {
          const x0 = pad.l + slot * i + (slot - groupW) / 2;
          return (
            <g key={m}>
              {hover === i && <rect x={pad.l + slot * i} y={pad.t} width={slot} height={innerH} className="viz-hover-band" />}
              {series.map((s, k) => {
                const v = s.values[i] ?? 0;
                const h = Math.max(0, y(0) - y(v));
                const r = Math.min(4, barW / 2, h);
                const bx = x0 + k * (barW + gap);
                return v > 0 ? (
                  <path key={s.key} fill={s.color}
                    d={`M${bx},${y(0)} V${y(v) + r} Q${bx},${y(v)} ${bx + r},${y(v)} H${bx + barW - r} Q${bx + barW},${y(v)} ${bx + barW},${y(v) + r} V${y(0)} Z`} />
                ) : null;
              })}
              {i % labelEvery === 0 && <text x={pad.l + slot * i + slot / 2} y={height - 8} className="viz-axis" textAnchor="middle">{monthLabel(m)}</text>}
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            </g>
          );
        })}
        <line x1={pad.l} x2={width - pad.r} y1={y(0)} y2={y(0)} className="viz-baseline" />
      </svg>
      {hover !== null && (
        <Tooltip x={pad.l + slot * hover + slot / 2} y={pad.t} width={width}>
          <strong>{monthLabel(months[hover], true)}</strong>
          {series.map((s) => <div key={s.key} className="viz-tip-row"><i style={{ background: s.color }} />{s.label}<b>{formatBRL(s.values[hover] ?? 0)}</b></div>)}
        </Tooltip>
      )}
    </div>
  );
}

/** Line chart with crosshair; supports negative values. */
export function LineChart({ months, series, height = 240, label, area }: { months: string[]; series: Series[]; height?: number; label: string; area?: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 56, r: 12, t: 12, b: 26 };
  const all = series.flatMap((s) => s.values);
  const rawMax = Math.max(0, ...all);
  const rawMin = Math.min(0, ...all);
  const max = niceMax(rawMax || 1);
  const min = rawMin < 0 ? -niceMax(-rawMin) : 0;
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (months.length <= 1 ? innerW / 2 : (i / (months.length - 1)) * innerW);
  const y = (v: number) => pad.t + innerH - ((v - min) / (max - min || 1)) * innerH;
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);
  const labelEvery = Math.ceil(months.length / Math.max(1, Math.floor(innerW / 52)));
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setHover(Math.round(rel * (months.length - 1)));
  };
  return (
    <div className="viz" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'viz-baseline' : 'viz-grid'} />
            <text x={pad.l - 8} y={y(t)} className="viz-axis" textAnchor="end" dominantBaseline="middle">{formatBRLCompact(t)}</text>
          </g>
        ))}
        {months.map((m, i) => i % labelEvery === 0 && <text key={m} x={x(i)} y={height - 8} className="viz-axis" textAnchor="middle">{monthLabel(m)}</text>)}
        {series.map((s) => {
          const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
          return (
            <g key={s.key}>
              {area && <path d={`${d} L${x(s.values.length - 1)},${y(Math.max(min, 0))} L${x(0)},${y(Math.max(min, 0))} Z`} fill={s.color} opacity={0.1} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          );
        })}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + innerH} className="viz-crosshair" />
            {series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4.5} fill={s.color} className="viz-dot" />)}
          </g>
        )}
        <rect x={pad.l} y={pad.t} width={innerW} height={innerH} fill="transparent" onMouseMove={onMove} onClick={onMove} />
      </svg>
      {hover !== null && (
        <Tooltip x={x(hover)} y={pad.t} width={width}>
          <strong>{monthLabel(months[hover], true)}</strong>
          {series.map((s) => <div key={s.key} className="viz-tip-row"><i style={{ background: s.color }} />{s.label}<b>{formatBRL(s.values[hover] ?? 0)}</b></div>)}
        </Tooltip>
      )}
    </div>
  );
}

/** Ranked horizontal bars with direct labels — used for categories, people, banks. */
export function HBars({ rows, total, onSelect }: { rows: { key: string; label: ReactNode; value: number; color: string; sub?: ReactNode }[]; total?: number; onSelect?: (key: string) => void }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = total ?? rows.reduce((s, r) => s + r.value, 0);
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.key} className={onSelect ? 'clickable' : ''} onClick={() => onSelect?.(r.key)}>
          <div className="hbar-top">
            <span className="hbar-label">{r.label}</span>
            <span className="hbar-value">{formatBRL(r.value)} <small>{sum ? Math.round((r.value / sum) * 100) : 0}%</small></span>
          </div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></div>
          {r.sub && <div className="hbar-sub">{r.sub}</div>}
        </li>
      ))}
    </ul>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="viz-legend">
      {items.map((i) => <span key={i.label}><i style={{ background: i.color }} className={i.dashed ? 'dashed' : ''} />{i.label}</span>)}
    </div>
  );
}

export const VIZ = {
  income: 'var(--viz-income)',
  expense: 'var(--viz-expense)',
  balance: 'var(--viz-balance)',
  prev: 'var(--viz-prev)',
};

import { useState } from 'react';
import { GET, qs } from '../lib/api.ts';
import { useLoad, useStore } from '../lib/store.tsx';
import type { Breakdown } from '../lib/types.ts';
import { Card, Money, Spinner, ErrorBox, Empty, Segmented, Avatar, Badge, Stat, PersonChip } from '../components/ui.tsx';
import { PeriodPicker, usePeriod, PersonSelect, AccountSelect, AccountChip, StatusBadge, type Period } from '../components/bits.tsx';
import { BarChart, LineChart, HBars, Legend, VIZ } from '../components/Charts.tsx';
import { formatBRL } from '../../../shared/money.ts';
import { formatDate, monthLabel, monthName, todayISO } from '../../../shared/dates.ts';
import { TRANSFER_PURPOSE_LABELS, PALETTE, type TransferPurpose } from '../../../shared/constants.ts';

type Tab = 'annual' | 'breakdown' | 'balances' | 'transfers' | 'cards';

export function ReportsPage() {
  const [tab, setTab] = useState<Tab>('annual');
  const year = Number(todayISO().slice(0, 4));
  const [period, setPeriod] = usePeriod({ mode: 'year', from: `${year}-01-01`, to: `${year}-12-31` });
  const [personId, setPersonId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  return (
    <>
      <div className="page-head">
        <div><h1>Relatórios</h1><p>Histórico completo, comparativos anuais e análises</p></div>
      </div>
      <div className="filters">
        <Segmented size="sm" value={tab} onChange={setTab} options={[
          { value: 'annual', label: 'Anual' }, { value: 'breakdown', label: 'Gastos e receitas' }, { value: 'balances', label: 'Saldos' },
          { value: 'transfers', label: 'Transferências' }, { value: 'cards', label: 'Cartões' },
        ]} />
        <PeriodPicker value={period} onChange={setPeriod} />
        <PersonSelect className="input input-sm" value={personId} onChange={setPersonId} emptyLabel="Todas as pessoas" includeInactive />
        {tab !== 'cards' && <AccountSelect className="input input-sm" value={accountId} onChange={setAccountId} emptyLabel="Todas as contas" />}
      </div>
      {tab === 'annual' && <Annual year={Number(period.from.slice(0, 4))} personId={personId} accountId={accountId} />}
      {tab === 'breakdown' && <BreakdownReport period={period} personId={personId} accountId={accountId} />}
      {tab === 'balances' && <Balances period={period} personId={personId} accountId={accountId} />}
      {tab === 'transfers' && <Transfers period={period} personId={personId} accountId={accountId} />}
      {tab === 'cards' && <Cards period={period} personId={personId} />}
    </>
  );
}

function pct(cur: number, prev: number) {
  if (!prev) return null;
  const v = ((cur - prev) / prev) * 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(0)}%`;
}

interface AnnualData { year: number; months: { month: string; income: number; expense: number; result: number; prevIncome: number; prevExpense: number }[]; totals: { income: number; expense: number; result: number }; prevTotals: { income: number; expense: number; result: number }; categories: (Breakdown & { prevIncome: number; prevExpense: number })[] }
interface YearRow { year: number; income: number; expense: number; result: number; transfers: number; transferCount: number }

function Annual({ year, personId, accountId }: { year: number; personId: number | null; accountId: number | null }) {
  const store = useStore();
  const f = { personId, accountId };
  const { data, error, reload } = useLoad(() => GET<AnnualData>('/api/reports/annual' + qs({ year, ...f })), [year, personId, accountId]);
  const years = useLoad(() => GET<YearRow[]>('/api/reports/years' + qs(f)), [personId, accountId]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const t = data.totals, p = data.prevTotals;
  return (
    <div className="stack">
      <div className="grid grid-3">
        <Card><Stat icon="arrowDown" tone="pos" label={`Receitas ${year}`} value={formatBRL(t.income)} sub={<>{year - 1}: {formatBRL(p.income)} {pct(t.income, p.income) && <Badge>{pct(t.income, p.income)}</Badge>}</>} /></Card>
        <Card><Stat icon="arrowUp" tone="neg" label={`Despesas ${year}`} value={formatBRL(t.expense)} sub={<>{year - 1}: {formatBRL(p.expense)} {pct(t.expense, p.expense) && <Badge>{pct(t.expense, p.expense)}</Badge>}</>} /></Card>
        <Card><Stat icon="scale" tone="accent" label={`Resultado ${year}`} value={<Money cents={t.result} sign="auto" />} sub={<>{year - 1}: {formatBRL(p.result)}</>} /></Card>
      </div>
      <Card title={`Despesas mês a mês · ${year} × ${year - 1}`} action={<Legend items={[{ label: String(year), color: VIZ.expense }, { label: String(year - 1), color: VIZ.prev }]} />}>
        <BarChart label="Despesas comparadas ano a ano" months={data.months.map((m) => m.month)} series={[
          { key: 'prev', label: String(year - 1), color: VIZ.prev, values: data.months.map((m) => m.prevExpense) },
          { key: 'cur', label: String(year), color: VIZ.expense, values: data.months.map((m) => m.expense) },
        ]} />
      </Card>
      <div className="grid grid-2">
        <Card title="Resumo mensal" pad={false}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Mês</th><th className="right">Receitas</th><th className="right">Despesas</th><th className="right">Resultado</th></tr></thead>
              <tbody>{data.months.map((m, i) => (
                <tr key={m.month}><td>{monthName(i + 1).replace(/^./, (c) => c.toUpperCase())}</td><td className="right"><Money cents={m.income} hideZero /></td><td className="right"><Money cents={m.expense} hideZero /></td><td className="right"><Money cents={m.result} sign="auto" /></td></tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
        <Card title="Categorias · comparação anual" pad={false}>
          {!data.categories.length ? <Empty title="Sem lançamentos no ano" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Categoria</th><th className="right">{year}</th><th className="right">{year - 1}</th><th className="right">Var.</th></tr></thead>
                <tbody>{data.categories.map((c) => {
                  const cat = store.category(c.key as number);
                  const cur = c.expense || c.income, prev = c.prevExpense || c.prevIncome;
                  return <tr key={String(c.key)}><td>{cat?.icon} {cat?.name ?? 'Sem categoria'} {cat?.kind === 'income' && <Badge tone="success">receita</Badge>}</td><td className="right"><Money cents={cur} /></td><td className="right"><Money cents={prev} hideZero /></td><td className="right small">{pct(cur, prev) ?? '—'}</td></tr>;
                })}</tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <Card title="Histórico por ano" pad={false}>
        {!years.data ? <Spinner /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Ano</th><th className="right">Receitas</th><th className="right">Despesas</th><th className="right">Resultado</th><th className="right">Transferido entre contas</th></tr></thead>
              <tbody>{[...years.data].reverse().map((y) => (
                <tr key={y.year}><td><b>{y.year}</b></td><td className="right"><Money cents={y.income} /></td><td className="right"><Money cents={y.expense} /></td><td className="right"><Money cents={y.result} sign="auto" /></td><td className="right muted"><Money cents={y.transfers} /> <span className="small">({y.transferCount})</span></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

type Group = 'category' | 'person' | 'funder' | 'bank' | 'account';
const GROUP_LABEL: Record<Group, string> = { category: 'Categoria', person: 'Pessoa (quem gastou)', funder: 'Titular (quem financiou)', bank: 'Banco', account: 'Conta / cartão' };

function BreakdownReport({ period, personId, accountId }: { period: Period; personId: number | null; accountId: number | null }) {
  const store = useStore();
  const [group, setGroup] = useState<Group>('category');
  const [measure, setMeasure] = useState<'expense' | 'income'>('expense');
  const { data, error, reload } = useLoad(() => GET<{ rows: Breakdown[]; totals: { income: number; expense: number; result: number } }>('/api/reports/breakdown' + qs({ group, from: period.from, to: period.to, personId, accountId })),
    [group, period.from, period.to, personId, accountId]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const describe = (key: Breakdown['key'], i: number) => {
    if (group === 'category') { const c = store.category(key as number); return { label: <>{c?.icon ?? '•'} {c?.name ?? 'Sem categoria'}</>, color: c?.color ?? '#94a3b8' }; }
    if (group === 'person' || group === 'funder') { const p = store.person(key as number); return { label: <><Avatar person={p} size={20} /> {p?.name ?? (group === 'person' ? 'Sem pessoa' : 'Sem titular')}</>, color: p?.color ?? '#94a3b8' }; }
    if (group === 'account') { const a = store.account(key as number); return { label: <AccountChip account={a} />, color: a?.color ?? '#94a3b8' }; }
    return { label: <>{String(key)}</>, color: PALETTE[i % PALETTE.length] };
  };
  const rows = (data?.rows ?? []).filter((r) => r[measure] > 0);
  return (
    <div className="stack">
      <div className="row wrap">
        <Segmented size="sm" value={group} onChange={setGroup} options={(Object.keys(GROUP_LABEL) as Group[]).map((g) => ({ value: g, label: GROUP_LABEL[g] }))} />
        <Segmented size="sm" value={measure} onChange={setMeasure} options={[{ value: 'expense', label: 'Despesas' }, { value: 'income', label: 'Receitas' }]} />
      </div>
      {!data ? <Spinner /> : (
        <div className="grid grid-main">
          <Card title={`${measure === 'expense' ? 'Despesas' : 'Receitas'} por ${GROUP_LABEL[group].toLowerCase()}`}>
            {rows.length ? <HBars rows={rows.map((r, i) => ({ key: String(r.key), value: r[measure], ...describe(r.key, i), sub: `${r.count} lançamento(s)` }))} /> : <Empty title="Sem dados no período" />}
          </Card>
          <Card title="Totais do período">
            <dl className="kv">
              <dt>Receitas</dt><dd className="pos">{formatBRL(data.totals.income)}</dd>
              <dt>Despesas</dt><dd className="neg">{formatBRL(data.totals.expense)}</dd>
              <dt>Resultado</dt><dd>{formatBRL(data.totals.result)}</dd>
            </dl>
            <p className="small muted" style={{ marginTop: 14 }}>Compras no cartão contam por parcela na data de vencimento da fatura. Transferências e pagamentos de fatura não entram nestes totais.</p>
          </Card>
        </div>
      )}
    </div>
  );
}

function Balances({ period, personId, accountId }: { period: Period; personId: number | null; accountId: number | null }) {
  const store = useStore();
  const from = period.mode === 'month' ? `${Number(period.from.slice(0, 4)) - 1}${period.from.slice(4)}` : period.from;
  const { data, error, reload } = useLoad(() => GET<{ months: string[]; accounts: { accountId: number; values: (number | null)[] }[]; total: number[] }>('/api/reports/balances' + qs({ from, to: period.to, personId, accountId })),
    [from, period.to, personId, accountId]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const accs = data.accounts.filter((a) => a.values.some((v) => v !== null));
  const series = accs.slice(0, 6).map((a) => { const acc = store.account(a.accountId); return { key: String(a.accountId), label: `${acc?.institution} · ${acc?.name}`, color: acc?.color ?? '#94a3b8', values: a.values.map((v) => v ?? 0) }; });
  return (
    <div className="stack">
      <Card title="Evolução do saldo total" action={<Legend items={[{ label: 'Saldo total', color: VIZ.balance }]} />}>
        <LineChart area label="Saldo total por mês" months={data.months} series={[{ key: 'total', label: 'Total', color: VIZ.balance, values: data.total }]} />
      </Card>
      {series.length > 1 && (
        <Card title="Saldo por conta" action={<Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />}>
          <LineChart label="Saldo por conta" months={data.months} series={series} />
          {accs.length > 6 && <p className="small muted">Mostrando 6 contas — veja todas na tabela abaixo.</p>}
        </Card>
      )}
      <Card title="Saldo ao fim de cada mês" pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Conta</th>{data.months.slice(-12).map((m) => <th key={m} className="right">{monthLabel(m)}</th>)}</tr></thead>
            <tbody>
              {accs.map((a) => <tr key={a.accountId}><td><AccountChip account={store.account(a.accountId)} /></td>{a.values.slice(-12).map((v, i) => <td key={i} className="right"><span className="money small">{v === null ? '—' : formatBRL(v)}</span></td>)}</tr>)}
              <tr><td><b>Total</b></td>{data.total.slice(-12).map((v, i) => <td key={i} className="right"><b className="money small">{formatBRL(v)}</b></td>)}</tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Transfers({ period, personId, accountId }: { period: Period; personId: number | null; accountId: number | null }) {
  const store = useStore();
  const { data, error, reload } = useLoad(() => GET<{ items: { id: number; purpose: string; fromAccountId: number; toAccountId: number; amount: number; date: string; description: string; status: string; responsiblePersonId: number | null; beneficiaryPersonId: number | null; crossOwner: boolean }[]; byPurpose: Record<string, number>; total: number }>(
    '/api/reports/transfers' + qs({ from: period.from, to: period.to, personId, accountId })), [period.from, period.to, personId, accountId]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  return (
    <div className="stack">
      <div className="grid grid-4 stats-mobile">
        <Card><Stat icon="swap" tone="accent" label="Total transferido" value={formatBRL(data.total)} sub="não conta como receita/despesa" /></Card>
        {Object.entries(data.byPurpose).slice(0, 3).map(([k, v]) => <Card key={k}><Stat label={TRANSFER_PURPOSE_LABELS[k as TransferPurpose]} value={formatBRL(v)} /></Card>)}
      </div>
      <Card title="Histórico de transferências" pad={false}>
        {!data.items.length ? <Empty icon="swap" title="Nenhuma transferência no período" /> : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead><tr><th>Data</th><th>Descrição</th><th>Origem → destino</th><th>Quem enviou</th><th>Para / despesas de</th><th>Status</th><th className="right">Valor</th></tr></thead>
              <tbody>{data.items.map((t) => (
                <tr key={t.id} className={t.status === 'cancelled' ? 'cancelled' : ''}>
                  <td data-m="hide" className="num">{formatDate(t.date)}</td>
                  <td data-m="main"><div className="desc">{t.description}</div><div className="desc-sub"><Badge tone="info">{TRANSFER_PURPOSE_LABELS[t.purpose as TransferPurpose]}</Badge>{t.crossOwner && <Badge>entre titulares</Badge>}<span className="only-mobile">{formatDate(t.date)}</span></div></td>
                  <td data-m="meta"><span className="row wrap" style={{ gap: 6 }}><AccountChip account={store.account(t.fromAccountId)} />→<AccountChip account={store.account(t.toAccountId)} /></span></td>
                  <td data-m="hide"><PersonChip person={store.person(t.responsiblePersonId)} empty="—" /></td>
                  <td data-m="hide">{t.beneficiaryPersonId ? <PersonChip person={store.person(t.beneficiaryPersonId)} /> : <span className="muted">—</span>}</td>
                  <td data-m="hide"><StatusBadge status={t.status} /></td>
                  <td data-m="amount" className="right"><Money cents={t.amount} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Cards({ period, personId }: { period: Period; personId: number | null }) {
  const store = useStore();
  const { data, error, reload } = useLoad(() => GET<{ spending: Breakdown[]; plans: { purchaseId: number; cardId: number; description: string; totalAmount: number; installmentsCount: number; purchaseDate: string; personId: number | null; remaining: number; remainingCount: number }[]; future: { month: string; total: number }[]; byPerson: { key: number | null; expense: number }[] }>(
    '/api/reports/cards' + qs({ from: period.from, to: period.to, personId })), [period.from, period.to, personId]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const committed = data.future.reduce((s, f) => s + f.total, 0);
  return (
    <div className="stack">
      <div className="grid grid-3">
        <Card title="Gastos por cartão no período">
          {data.spending.length ? <HBars rows={data.spending.map((r) => { const c = store.card(r.key as number); return { key: String(r.key), label: c?.name ?? '—', value: r.expense, color: c?.color ?? '#94a3b8', sub: `${r.count} parcela(s)` }; })} /> : <Empty title="Sem gastos no período" />}
        </Card>
        <Card title="Gastos no cartão por pessoa">
          {data.byPerson.length ? <HBars rows={data.byPerson.map((r) => { const p = store.person(r.key); return { key: String(r.key), label: <><Avatar person={p} size={20} /> {p?.name ?? 'Sem pessoa'}</>, value: r.expense, color: p?.color ?? '#94a3b8' }; })} /> : <Empty title="Sem gastos no período" />}
        </Card>
        <Card><Stat icon="calendar" tone="accent" label="Comprometido em faturas futuras" value={formatBRL(committed)} sub={`${data.future.length} fatura(s) a partir deste mês`} /></Card>
      </div>
      {data.future.length > 0 && (
        <Card title="Faturas futuras (parcelas já lançadas)" action={<Legend items={[{ label: 'Total da fatura', color: VIZ.expense }]} />}>
          <BarChart label="Valor comprometido por fatura futura" months={data.future.map((f) => f.month)} series={[{ key: 'f', label: 'Fatura', color: VIZ.expense, values: data.future.map((f) => f.total) }]} height={200} />
        </Card>
      )}
      <Card title="Parcelamentos em andamento" pad={false}>
        {!data.plans.length ? <Empty icon="card" title="Nenhum parcelamento em andamento" /> : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead><tr><th>Compra</th><th>Cartão</th><th>Responsável</th><th>Data</th><th className="right">Total</th><th className="right">Restante</th></tr></thead>
              <tbody>{data.plans.map((p) => (
                <tr key={p.purchaseId}>
                  <td data-m="main"><div className="desc">{p.description}</div><div className="desc-sub">{p.installmentsCount - p.remainingCount}/{p.installmentsCount} parcelas vencidas · faltam {p.remainingCount}</div></td>
                  <td data-m="meta"><AccountChip card={store.card(p.cardId)} /></td>
                  <td data-m="hide"><PersonChip person={store.person(p.personId)} /></td>
                  <td data-m="hide" className="num">{formatDate(p.purchaseDate)}</td>
                  <td data-m="hide" className="right"><Money cents={p.totalAmount} /></td>
                  <td data-m="amount" className="right"><Money cents={p.remaining} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

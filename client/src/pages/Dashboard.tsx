import { useState } from 'react';
import { GET, qs } from '../lib/api.ts';
import { useLoad, useStore } from '../lib/store.tsx';
import { useEntry } from '../lib/entry.tsx';
import { navigate } from '../lib/router.ts';
import type { Dashboard } from '../lib/types.ts';
import { Card, Stat, Money, Spinner, ErrorBox, Empty, Segmented, Avatar, Badge, Button } from '../components/ui.tsx';
import { PeriodPicker, usePeriod, AccountChip, PersonSelect, AccountSelect, CategorySelect } from '../components/bits.tsx';
import { BarChart, LineChart, HBars, Legend, VIZ } from '../components/Charts.tsx';
import { formatBRL } from '../../../shared/money.ts';
import { formatDate, monthLabel } from '../../../shared/dates.ts';
import { invoiceTone, INVOICE_STATUS_LABEL } from './Cards.tsx';

type View = 'consolidated' | 'person' | 'account';

export function DashboardPage() {
  const store = useStore();
  const { openNew } = useEntry();
  const [period, setPeriod] = usePeriod();
  const [view, setView] = useState<View>('consolidated');
  const [personId, setPersonId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const pid = view === 'person' ? personId ?? store.people.find((p) => p.active)?.id ?? null : null;
  const aid = view === 'account' ? accountId ?? store.accounts.find((a) => a.active)?.id ?? null : null;
  const { data, error, loading, reload } = useLoad(
    () => GET<Dashboard>('/api/dashboard' + qs({ from: period.from, to: period.to, personId: pid, accountId: aid, categoryId })),
    [period.from, period.to, pid, aid, categoryId],
  );

  if (!store.accounts.length) {
    return (
      <>
        <div className="page-head"><div><h1>Painel</h1><p>Visão geral das finanças da família</p></div></div>
        <Card><Empty icon="bank" title="Comece cadastrando pessoas e contas" text="Cadastre os membros da família e as contas bancárias — quem é titular e quem usa cada conta. Depois registre receitas, despesas e transferências."
          action={<div className="row"><Button onClick={() => navigate('pessoas')} icon="users">Pessoas</Button><Button variant="primary" onClick={() => navigate('contas')} icon="bank">Contas</Button></div>} /></Card>
      </>
    );
  }

  const d = data;
  const prevDelta = d?.previous ? d.totals.expense - d.previous.expense : null;
  const months = d?.evolution.map((e) => e.month) ?? [];

  return (
    <>
      <div className="page-head">
        <div><h1>Painel</h1><p>{view === 'consolidated' ? 'Visão consolidada da família' : view === 'person' ? `Visão individual · ${store.person(pid)?.name ?? ''}` : `Visão da conta · ${store.account(aid)?.institution ?? ''}`}</p></div>
        <div className="page-actions hide-mobile"><Button variant="primary" icon="plus" onClick={() => openNew()}>Novo lançamento</Button></div>
      </div>

      <div className="filters" role="search">
        <PeriodPicker value={period} onChange={setPeriod} />
        <Segmented size="sm" value={view} onChange={setView} options={[{ value: 'consolidated', label: 'Consolidado' }, { value: 'person', label: 'Pessoa' }, { value: 'account', label: 'Conta' }]} />
        {view === 'person' && <PersonSelect className="input input-sm" value={pid} onChange={setPersonId} emptyLabel="Sem pessoa atribuída" />}
        {view === 'account' && <AccountSelect className="input input-sm" value={aid} onChange={setAccountId} />}
        <CategorySelect className="input input-sm" value={categoryId} onChange={setCategoryId} emptyLabel="Todas as categorias" />
        {loading && d && <span className="spinner sm" aria-label="Atualizando" />}
      </div>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {!d ? <Spinner /> : (
        <div className="stack">
          <div className="grid grid-4 stats-mobile">
            <Card className="hero">
              <Stat icon="wallet" label={view === 'account' ? 'Saldo da conta' : view === 'person' ? 'Saldo nas contas da pessoa' : 'Saldo consolidado'}
                value={formatBRL(d.balance.consolidated)} sub={<>em {formatDate(d.balance.asOf)} · previsto {formatBRL(d.balance.projected)}</>} />
            </Card>
            <Card><Stat icon="arrowDown" tone="pos" label="Receitas" value={<Money cents={d.totals.income} />} sub={d.pending.income ? `+ ${formatBRL(d.pending.income)} pendente` : 'no período'} /></Card>
            <Card><Stat icon="arrowUp" tone="neg" label="Despesas" value={<Money cents={d.totals.expense} />}
              sub={prevDelta !== null ? <span className={prevDelta > 0 ? 'neg' : 'pos'}>{prevDelta > 0 ? '▲' : '▼'} {formatBRL(Math.abs(prevDelta))} vs. mês anterior</span> : d.pending.expense ? `+ ${formatBRL(d.pending.expense)} pendente` : 'no período'} /></Card>
            <Card><Stat icon="scale" tone="accent" label="Resultado" value={<Money cents={d.totals.result} sign="auto" />} sub="receitas − despesas (sem transferências)" /></Card>
          </div>

          <div className="grid grid-main">
            <Card title="Receitas × despesas" action={<Legend items={[{ label: 'Receitas', color: VIZ.income }, { label: 'Despesas', color: VIZ.expense }]} />}>
              {d.evolution.every((e) => !e.income && !e.expense) ? <Empty icon="chart" title="Sem movimentações" text="Nenhuma receita ou despesa confirmada nestes meses." /> :
                <BarChart label="Receitas e despesas por mês" months={months} series={[
                  { key: 'income', label: 'Receitas', color: VIZ.income, values: d.evolution.map((e) => e.income) },
                  { key: 'expense', label: 'Despesas', color: VIZ.expense, values: d.evolution.map((e) => e.expense) },
                ]} />}
            </Card>
            <Card title="Saldos por conta" action={<Button size="sm" variant="ghost" onClick={() => navigate('contas')}>Ver contas</Button>}>
              <ul className="list">
                {d.balance.accounts.filter((a) => a.active || a.balance !== 0).sort((a, b) => b.balance - a.balance).map((a) => {
                  const acc = store.account(a.accountId);
                  const owner = store.person(acc?.ownerPersonId);
                  return (
                    <li key={a.accountId} className="list-row">
                      <span className="tile-logo" style={{ background: acc?.color, width: 34, height: 34, fontSize: 12, borderRadius: 10 }}>{acc?.icon || acc?.institution.slice(0, 2).toUpperCase()}</span>
                      <div className="grow"><div className="title">{acc?.institution} <span className="muted">· {acc?.name}</span></div><div className="sub">Titular: {owner?.name ?? '—'}</div></div>
                      <Money cents={a.balance} className={a.balance < 0 ? 'neg' : ''} />
                    </li>
                  );
                })}
                {!d.balance.accounts.length && <Empty title="Nenhuma conta nesta visão" />}
              </ul>
            </Card>
          </div>

          <div className="grid grid-3">
            <Card title="Gastos por categoria">
              {d.byCategory.length ? <HBars rows={d.byCategory.slice(0, 8).map((r) => {
                const c = store.category(r.key as number);
                return { key: String(r.key), label: <>{c?.icon ?? '•'} {c?.name ?? 'Sem categoria'}</>, value: r.expense, color: c?.color ?? '#94a3b8' };
              })} onSelect={(k) => setCategoryId(k === 'null' ? null : Number(k))} /> : <Empty title="Sem despesas no período" />}
            </Card>
            <Card title="Quem gastou">
              {d.byPerson.length ? <HBars rows={d.byPerson.map((r) => {
                const p = store.person(r.key as number);
                return { key: String(r.key), label: <><Avatar person={p} size={20} /> {p?.name ?? 'Sem pessoa'}</>, value: r.expense, color: p?.color ?? '#94a3b8' };
              })} /> : <Empty title="Sem despesas no período" />}
            </Card>
            <Card title="Quem financiou" action={<Button size="sm" variant="ghost" onClick={() => navigate('acertos')}>Acertos</Button>}>
              {d.byFunder.length ? <HBars rows={d.byFunder.map((r) => {
                const p = store.person(r.key as number);
                return { key: String(r.key), label: <><Avatar person={p} size={20} /> {p?.name ?? 'Conta sem titular'}</>, value: r.expense, color: p?.color ?? '#94a3b8', sub: 'titular da conta/cartão usado' };
              })} /> : <Empty title="Sem despesas no período" />}
            </Card>
          </div>

          <div className="grid grid-main">
            <Card title="Evolução do saldo" action={<Legend items={[{ label: 'Saldo no fim do mês', color: VIZ.balance }]} />}>
              <LineChart area label="Saldo ao fim de cada mês" months={months} series={[{ key: 'balance', label: 'Saldo', color: VIZ.balance, values: d.evolution.map((e) => e.balance) }]} height={220} />
            </Card>
            <div className="stack">
              <Card title="Próximas faturas" action={<Button size="sm" variant="ghost" onClick={() => navigate('cartoes')}>Cartões</Button>}>
                {d.upcomingInvoices.length ? (
                  <ul className="list">{d.upcomingInvoices.map((i) => {
                    const c = store.card(i.cardId);
                    return (
                      <li key={i.id} className="list-row clickable" style={{ cursor: 'pointer' }} onClick={() => navigate(`cartoes/${i.cardId}?fatura=${i.id}`)}>
                        <span className="acct-dot" style={{ background: c?.color, width: 12, height: 12 }} />
                        <div className="grow"><div className="title">{c?.name} · <span>{monthLabel(i.referenceMonth)}</span></div><div className="sub">vence {formatDate(i.dueDate)}</div></div>
                        <div style={{ textAlign: 'right' }}><Money cents={i.remaining} /><div><Badge tone={invoiceTone(i.status)}>{INVOICE_STATUS_LABEL[i.status]}</Badge></div></div>
                      </li>
                    );
                  })}</ul>
                ) : <Empty icon="card" title="Nenhuma fatura em aberto" />}
              </Card>
              <Card title="Contas mais movimentadas">
                {d.topAccounts.length ? (
                  <ul className="list">{d.topAccounts.map((t) => (
                    <li key={t.accountId} className="list-row">
                      <div className="grow"><AccountChip account={store.account(t.accountId)} /><div className="sub">{t.count} movimentações</div></div>
                      <Money cents={t.total} />
                    </li>
                  ))}</ul>
                ) : <Empty title="Sem movimentações no período" />}
              </Card>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

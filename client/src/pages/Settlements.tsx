import { useState } from 'react';
import { GET, POST, DEL, qs, ApiError } from '../lib/api.ts';
import { useLoad, useStore } from '../lib/store.tsx';
import { useToast } from '../lib/toast.tsx';
import { useEntry } from '../lib/entry.tsx';
import { Card, Money, Spinner, ErrorBox, Empty, Avatar, Button, Sheet, Field, Badge, IconButton, Confirm, Segmented } from '../components/ui.tsx';
import { Icon } from '../components/Icon.tsx';
import { AccountChip, MoneyInput, toInput } from '../components/bits.tsx';
import { formatBRL } from '../../../shared/money.ts';
import { formatDate, todayISO } from '../../../shared/dates.ts';
import { moneyField } from '../../../shared/validation.ts';

interface Pair { a: number; b: number; aFundedB: number; bFundedA: number; aSettledToB: number; bSettledToA: number; settled: number; debtor: number | null; creditor: number | null; outstanding: number }
interface PersonSummary { personId: number; spent: number; spentOwnMoney: number; spentOthersMoney: number; spentNoFunder: number; fundedForOthers: number; coverageSent: number; coverageReceived: number; owes: number; owed: number; net: number }
interface Data {
  pairs: Pair[]; people: PersonSummary[];
  coverage: { id: number; funderPersonId: number | null; beneficiaryPersonId: number; amount: number; date: string; description: string; fromAccountId: number; toAccountId: number; countedAsFunding: boolean }[];
  reimbursements: { id: number; debtor: number; creditor: number; amount: number; date: string; description: string }[];
  adjustments: { id: number; debtor: number; creditor: number; amount: number; date: string; notes: string | null }[];
  details: { source: string; id: number; date: string; description: string; amount: number; personId: number; funderPersonId: number; accountId: number; cardId: number | null }[];
}

export function SettlementsPage() {
  const store = useStore();
  const toast = useToast();
  const { openNew } = useEntry();
  const [range, setRange] = useState<'all' | 'year'>('all');
  const year = todayISO().slice(0, 4);
  const { data, error, reload } = useLoad(() => GET<Data>('/api/settlements' + qs(range === 'year' ? { from: `${year}-01-01`, to: `${year}-12-31` } : {})), [range]);
  const [adjust, setAdjust] = useState<Pair | null>(null);
  const [delAdj, setDelAdj] = useState<number | null>(null);
  const P = (id: number | null | undefined) => store.person(id);

  return (
    <>
      <div className="page-head">
        <div><h1>Quem deve a quem?</h1><p>Quem gastou, de quem era a conta usada, quem financiou e o que já foi acertado</p></div>
        <div className="page-actions">
          <Segmented size="sm" value={range} onChange={setRange} options={[{ value: 'all', label: 'Todo o período' }, { value: 'year', label: year }]} />
          <Button icon="swap" onClick={() => openNew({ kind: 'transfer', purpose: 'reimbursement' })}>Registrar reembolso</Button>
        </div>
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data ? <Spinner /> : (
        <div className="stack">
          <div className="callout"><Icon name="info" /><span>
            Uma despesa feita por uma pessoa em conta ou cartão de <b>outro titular</b> é considerada financiada pelo titular.
            Transferências de cobertura entre contas do <b>mesmo titular</b> são informativas (o dinheiro já foi contado na despesa) e transferências nunca viram receita ou despesa.
            Reembolsos e acertos manuais reduzem o saldo em aberto.
          </span></div>

          <Card title="Saldos em aberto entre pessoas">
            {!data.pairs.length ? <Empty icon="scale" title="Nenhum valor entre pessoas" text="Quando alguém gastar usando a conta ou cartão de outra pessoa, o valor aparece aqui." /> : (
              <div className="stack" style={{ gap: 10 }}>
                {data.pairs.map((p) => (
                  <div key={`${p.a}-${p.b}`} className="card" style={{ boxShadow: 'none', padding: 14 }}>
                    <div className="flow">
                      <div className="flow-person"><Avatar person={P(p.debtor ?? p.b)} size={36} /><div><b>{P(p.debtor ?? p.b)?.name}</b><div className="small muted">{p.outstanding ? 'deve' : 'quitado'}</div></div></div>
                      <div className="flow-arrow"><b className={p.outstanding ? '' : 'pos'}>{formatBRL(p.outstanding)}</b><span>{p.outstanding ? 'em aberto →' : '✓ sem pendências'}</span></div>
                      <div className="flow-person" style={{ justifyContent: 'flex-end' }}><div style={{ textAlign: 'right' }}><b>{P(p.creditor ?? p.a)?.name}</b><div className="small muted">financiou</div></div><Avatar person={P(p.creditor ?? p.a)} size={36} /></div>
                    </div>
                    <dl className="kv" style={{ marginTop: 12 }}>
                      {p.aFundedB > 0 && <><dt>{P(p.a)?.name} financiou gastos de {P(p.b)?.name}</dt><dd>{formatBRL(p.aFundedB)}</dd></>}
                      {p.bFundedA > 0 && <><dt>{P(p.b)?.name} financiou gastos de {P(p.a)?.name}</dt><dd>{formatBRL(p.bFundedA)}</dd></>}
                      <dt>Já acertado</dt><dd className="pos">{formatBRL(p.settled)}</dd>
                    </dl>
                    {p.outstanding > 0 && (
                      <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
                        <Button size="sm" icon="swap" onClick={() => openNew({ kind: 'transfer', purpose: 'reimbursement', beneficiaryPersonId: p.creditor! })}>Reembolsar com transferência</Button>
                        <Button size="sm" variant="ghost" icon="check" onClick={() => setAdjust(p)}>Marcar como acertado</Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Resumo por pessoa" pad={false}>
            {!data.people.length ? <Empty title="Sem dados no período" /> : (
              <div className="table-wrap">
                <table className="table responsive">
                  <thead><tr><th style={{ width: 44 }} /><th>Pessoa</th><th className="right">Gastou</th><th className="right">Com dinheiro próprio</th><th className="right">Com dinheiro de outros</th><th className="right">Financiou para outros</th><th className="right">Transferiu p/ cobrir</th><th className="right">Saldo</th></tr></thead>
                  <tbody>
                    {data.people.map((s) => (
                      <tr key={s.personId}>
                        <td data-m="icon"><Avatar person={P(s.personId)} size={30} /></td>
                        <td data-m="main"><div className="desc">{P(s.personId)?.name}</div>
                          <div className="desc-sub only-mobile">gastou {formatBRL(s.spent)} · financiou {formatBRL(s.fundedForOthers)}</div></td>
                        <td data-m="hide" className="right"><Money cents={s.spent} /></td>
                        <td data-m="hide" className="right"><Money cents={s.spentOwnMoney} hideZero /></td>
                        <td data-m="hide" className="right"><Money cents={s.spentOthersMoney} hideZero /></td>
                        <td data-m="hide" className="right"><Money cents={s.fundedForOthers} hideZero /></td>
                        <td data-m="hide" className="right"><Money cents={s.coverageSent} hideZero /></td>
                        <td data-m="amount" className="right">{s.net === 0 ? <span className="muted">—</span> : <><Money cents={s.net} sign="auto" /><div className="small muted">{s.net > 0 ? 'a receber' : 'a pagar'}</div></>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid grid-2">
            <Card title="Gastos com dinheiro de outro titular">
              {!data.details.length ? <Empty title="Nenhum gasto em conta de terceiros" /> : (
                <ul className="list">{data.details.slice(0, 50).map((d) => (
                  <li key={`${d.source}-${d.id}`} className="list-row">
                    <Avatar person={P(d.personId)} size={28} />
                    <div className="grow">
                      <div className="title">{d.description}</div>
                      <div className="sub row wrap" style={{ gap: 6 }}>{formatDate(d.date)} · {d.cardId ? <AccountChip card={store.card(d.cardId)} /> : <AccountChip account={store.account(d.accountId)} />} · titular {P(d.funderPersonId)?.name}</div>
                    </div>
                    <Money cents={d.amount} />
                  </li>
                ))}</ul>
              )}
            </Card>
            <div className="stack">
              <Card title="Transferências para cobrir despesas">
                {!data.coverage.length ? <Empty title="Nenhuma transferência de cobertura" /> : (
                  <ul className="list">{data.coverage.map((c) => (
                    <li key={c.id} className="list-row">
                      <Avatar person={P(c.funderPersonId)} size={28} />
                      <div className="grow">
                        <div className="title">{P(c.funderPersonId)?.name ?? '—'} → despesas de {P(c.beneficiaryPersonId)?.name}</div>
                        <div className="sub row wrap" style={{ gap: 6 }}>{formatDate(c.date)} · <AccountChip account={store.account(c.fromAccountId)} /> → <AccountChip account={store.account(c.toAccountId)} /></div>
                        <div className="sub">{c.countedAsFunding ? <Badge tone="info">conta como financiamento</Badge> : <Badge>informativa · mesmo titular</Badge>}</div>
                      </div>
                      <Money cents={c.amount} />
                    </li>
                  ))}</ul>
                )}
              </Card>
              <Card title="Acertos realizados">
                {!data.reimbursements.length && !data.adjustments.length ? <Empty title="Nenhum acerto registrado" /> : (
                  <ul className="list">
                    {data.reimbursements.map((r) => (
                      <li key={`r${r.id}`} className="list-row">
                        <Icon name="swap" />
                        <div className="grow"><div className="title">{P(r.debtor)?.name} → {P(r.creditor)?.name}</div><div className="sub">{formatDate(r.date)} · reembolso por transferência</div></div>
                        <Money cents={r.amount} className="pos" />
                      </li>
                    ))}
                    {data.adjustments.map((r) => (
                      <li key={`a${r.id}`} className="list-row">
                        <Icon name="check" />
                        <div className="grow"><div className="title">{P(r.debtor)?.name} → {P(r.creditor)?.name}</div><div className="sub">{formatDate(r.date)} · acerto manual{r.notes ? ` · ${r.notes}` : ''}</div></div>
                        <Money cents={r.amount} className="pos" />
                        <IconButton icon="trash" label="Desfazer acerto" onClick={() => setDelAdj(r.id)} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </div>
      )}
      <AdjustmentForm pair={adjust} onClose={() => setAdjust(null)} onDone={() => { reload(); toast('success', 'Acerto registrado'); }} />
      <Confirm open={delAdj !== null} danger title="Desfazer acerto?" confirmLabel="Desfazer" onClose={() => setDelAdj(null)} onConfirm={async () => {
        try { await DEL(`/api/settlements/adjustments/${delAdj}`); reload(); toast('success', 'Acerto desfeito'); } catch (e) { toast('error', (e as Error).message); }
        setDelAdj(null);
      }} />
    </>
  );
}

function AdjustmentForm({ pair, onClose, onDone }: { pair: Pair | null; onClose: () => void; onDone: () => void }) {
  const store = useStore();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastPair, setLastPair] = useState<Pair | null>(null);
  if (pair !== lastPair) { setLastPair(pair); if (pair) { setAmount(toInput(pair.outstanding)); setNotes(''); setError(null); setDate(todayISO()); } }
  async function submit() {
    const m = moneyField(amount);
    if (m.error) { setError(m.error); return; }
    setBusy(true);
    try {
      await POST('/api/settlements/adjustments', { debtorPersonId: pair!.debtor, creditorPersonId: pair!.creditor, amount: m.cents, date, notes });
      onDone(); onClose();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Erro inesperado'); } finally { setBusy(false); }
  }
  return (
    <Sheet open={!!pair} title="Marcar como acertado" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit}>Confirmar</Button></>}>
      {pair && (
        <div className="stack" style={{ gap: 14 }}>
          <p className="muted" style={{ margin: 0 }}>Use quando a dívida foi perdoada ou paga fora do app. Não movimenta saldos de contas.
            {' '}<b>{store.person(pair.debtor)?.name}</b> → <b>{store.person(pair.creditor)?.name}</b></p>
          {error && <ErrorBox message={error} />}
          <Field label="Valor" hint={`Em aberto: ${formatBRL(pair.outstanding)}`}>{(id) => <MoneyInput id={id} value={amount} onChange={setAmount} large />}</Field>
          <Field label="Data">{(id) => <input id={id} type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label="Observação">{(id) => <input id={id} className="input" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: presente de aniversário" />}</Field>
        </div>
      )}
    </Sheet>
  );
}

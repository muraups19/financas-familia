import { useEffect, useState } from 'react';
import { GET, POST, PUT, DEL, ApiError } from '../lib/api.ts';
import { useLoad, useStore } from '../lib/store.tsx';
import { useToast } from '../lib/toast.tsx';
import { useEntry } from '../lib/entry.tsx';
import { navigate, type Route } from '../lib/router.ts';
import type { Card as CardT, Invoice, InvoiceStatus } from '../lib/types.ts';
import { Button, Card, Sheet, Field, ErrorBox, Empty, Money, Badge, Confirm, IconButton, Spinner, PersonChip } from '../components/ui.tsx';
import { Icon } from '../components/Icon.tsx';
import { PersonSelect, AccountSelect, MoneyInput, toInput, CategoryChip, AccountChip } from '../components/bits.tsx';
import { moneyField } from '../../../shared/validation.ts';
import { formatBRL } from '../../../shared/money.ts';
import { formatDate, monthLabel, todayISO } from '../../../shared/dates.ts';

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = { open: 'Aberta', closed: 'Fechada', paid: 'Paga', overdue: 'Vencida', empty: 'Sem compras' };
export const invoiceTone = (s: InvoiceStatus) => (s === 'paid' ? 'success' : s === 'overdue' ? 'danger' : s === 'closed' ? 'warning' : s === 'open' ? 'info' : 'neutral') as 'success' | 'danger' | 'warning' | 'info' | 'neutral';
const CARD_COLORS = ['#111827', '#1e3a8a', '#7c2d12', '#581c87', '#065f46', '#9f1239', '#334155', '#cc092f'];

interface InvoiceDetail extends Invoice {
  items: { id: number; number: number; amount: number; purchaseId: number; description: string; purchaseDate: string; installmentsCount: number; totalAmount: number; categoryId: number | null; personId: number | null; status: string }[];
  payments: { id: number; accountId: number; amount: number; date: string; status: string; personId: number | null; notes: string | null }[];
}

export function CardsPage({ route }: { route: Route }) {
  const store = useStore();
  const { openNew } = useEntry();
  const [editing, setEditing] = useState<CardT | null | 'new'>(null);
  const selectedId = Number(route.id) || store.cards.find((c) => c.active)?.id || store.cards[0]?.id || null;
  const selected = store.card(selectedId);

  return (
    <>
      <div className="page-head">
        <div><h1>Cartões de crédito</h1><p>Compras parceladas, faturas e pagamentos</p></div>
        <div className="page-actions">
          {store.cards.length > 0 && <Button icon="plus" onClick={() => openNew({ kind: 'purchase', cardId: selectedId ?? undefined })}>Nova compra</Button>}
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Novo cartão</Button>
        </div>
      </div>
      {!store.cards.length ? (
        <Empty icon="card" title="Nenhum cartão cadastrado" text="Cadastre cartões vinculados às contas bancárias. As compras são distribuídas automaticamente nas faturas e o pagamento da fatura não é contado novamente como despesa."
          action={<Button variant="primary" icon="plus" onClick={() => setEditing('new')} disabled={!store.accounts.length}>{store.accounts.length ? 'Cadastrar cartão' : 'Cadastre uma conta primeiro'}</Button>} />
      ) : (
        <div className="stack">
          <div className="tiles">
            {store.cards.map((c) => {
              const usedPct = c.creditLimit ? Math.min(100, (c.usedLimit / c.creditLimit) * 100) : 0;
              return (
                <article key={c.id} className={`tile ${c.active ? '' : 'inactive'}`} style={{ outline: c.id === selectedId ? '2px solid var(--accent)' : undefined, cursor: 'pointer' }} onClick={() => navigate(`cartoes/${c.id}`)}>
                  <div className="credit-card" style={{ background: `linear-gradient(135deg, ${c.color}, ${c.color}cc 60%, #00000099)` }}>
                    <div className="row-between"><div><div className="cc-name">{c.name}</div><div className="cc-bank">{c.institution}</div></div><span className="cc-chip" /></div>
                    <div className="cc-foot">
                      <div>Fatura aberta<b>{formatBRL(c.currentInvoice.total)}</b></div>
                      <div style={{ textAlign: 'right' }}>fecha dia {c.closingDay}<br />vence dia {c.dueDay}</div>
                    </div>
                  </div>
                  <div>
                    <div className="row-between small" style={{ marginBottom: 6 }}><span className="muted">Limite usado {formatBRL(c.usedLimit)}</span><span>Disponível <b className="money">{formatBRL(c.availableLimit)}</b></span></div>
                    <div className="meter"><div style={{ width: `${usedPct}%`, background: usedPct > 85 ? 'var(--neg)' : 'var(--accent)' }} /></div>
                  </div>
                  <div className="row-between small">
                    <PersonChip person={store.person(c.ownerPersonId)} empty="Sem titular" />
                    <span className="row" style={{ gap: 4 }}>
                      {!c.active && <Badge>Inativo</Badge>}
                      <IconButton icon="edit" label="Editar cartão" onClick={() => setEditing(c)} />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
          {selected && <CardInvoices card={selected} route={route} />}
        </div>
      )}
      <CardForm open={editing !== null} card={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
    </>
  );
}

function CardInvoices({ card, route }: { card: CardT; route: Route }) {
  const { data, error, reload } = useLoad(() => GET<Invoice[]>(`/api/cards/${card.id}/invoices`), [card.id]);
  const [openId, setOpenId] = useState<number | null>(Number(route.query.get('fatura')) || null);
  useEffect(() => { setOpenId(Number(route.query.get('fatura')) || null); }, [route.query]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const today = todayISO();
  const sorted = [...data].sort((a, b) => b.referenceMonth.localeCompare(a.referenceMonth));
  return (
    <Card title={`Faturas · ${card.name}`} pad={false}>
      {!sorted.length ? <Empty icon="receipt" title="Nenhuma fatura ainda" text="As faturas são criadas automaticamente ao registrar compras." /> : (
        <div className="table-wrap">
          <table className="table responsive">
            <thead><tr><th style={{ width: 44 }} /><th>Fatura</th><th>Fechamento</th><th>Vencimento</th><th>Status</th><th className="right">Total</th><th className="right">Pago</th><th className="right">Em aberto</th></tr></thead>
            <tbody>
              {sorted.map((i) => (
                <tr key={i.id} className="clickable" onClick={() => setOpenId(i.id)}>
                  <td data-m="icon"><span className="kind-icon kind-card"><Icon name="receipt" size={16} /></span></td>
                  <td data-m="main"><div className="desc">{monthLabel(i.referenceMonth, true)}</div>
                    <div className="desc-sub only-mobile">vence {formatDate(i.dueDate)} · <Badge tone={invoiceTone(i.status)}>{INVOICE_STATUS_LABEL[i.status]}</Badge></div>
                    {i.dueDate >= today && i.closingDate <= today && i.status !== 'paid' && <div className="desc-sub hide-mobile">fatura a pagar</div>}
                  </td>
                  <td data-m="hide" className="num">{formatDate(i.closingDate)}</td>
                  <td data-m="hide" className="num">{formatDate(i.dueDate)}</td>
                  <td data-m="hide"><Badge tone={invoiceTone(i.status)}>{INVOICE_STATUS_LABEL[i.status]}</Badge></td>
                  <td data-m="amount" className="right"><Money cents={i.total} /></td>
                  <td data-m="hide" className="right"><Money cents={i.paid} hideZero /></td>
                  <td data-m="hide" className="right"><Money cents={i.remaining} hideZero /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <InvoiceSheet invoiceId={openId} card={card} onClose={() => { setOpenId(null); if (route.query.get('fatura')) navigate(`cartoes/${card.id}`); }} />
    </Card>
  );
}

function InvoiceSheet({ invoiceId, card, onClose }: { invoiceId: number | null; card: CardT; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const { openEdit } = useEntry();
  const { data, error, reload } = useLoad(() => (invoiceId ? GET<InvoiceDetail>(`/api/invoices/${invoiceId}`) : Promise.resolve(null)), [invoiceId]);
  const [paying, setPaying] = useState(false);
  const [delPay, setDelPay] = useState<number | null>(null);
  return (
    <Sheet open={!!invoiceId} wide title={data ? `Fatura de ${monthLabel(data.referenceMonth, true)}` : 'Fatura'} onClose={onClose}
      footer={data && data.remaining > 0 ? <Button variant="primary" icon="check" onClick={() => setPaying(true)}>Pagar fatura ({formatBRL(data.remaining)})</Button> : undefined}>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data ? <Spinner /> : (
        <div className="stack">
          <div className="grid grid-3">
            <div className="stat"><div className="stat-label">Total</div><div className="stat-value" style={{ fontSize: 22 }}>{formatBRL(data.total)}</div><div className="stat-sub">vence {formatDate(data.dueDate)}</div></div>
            <div className="stat"><div className="stat-label">Pago</div><div className="stat-value pos" style={{ fontSize: 22 }}>{formatBRL(data.paid)}</div><div className="stat-sub">fecha {formatDate(data.closingDate)}</div></div>
            <div className="stat"><div className="stat-label">Em aberto</div><div className="stat-value" style={{ fontSize: 22 }}>{formatBRL(data.remaining)}</div><div className="stat-sub"><Badge tone={invoiceTone(data.status)}>{INVOICE_STATUS_LABEL[data.status]}</Badge></div></div>
          </div>
          <div className="callout"><span>ℹ️</span><span>As compras abaixo já contam como despesas (por parcela, no vencimento). O pagamento da fatura só movimenta o saldo da conta — <b>não é contado novamente como despesa</b>.</span></div>
          <div>
            <h3 style={{ fontSize: 15, marginBottom: 6 }}>Compras e parcelas</h3>
            {!data.items.length ? <Empty title="Sem compras nesta fatura" /> : (
              <ul className="list">
                {data.items.map((i) => (
                  <li key={i.id} className="list-row" style={{ opacity: i.status === 'cancelled' ? 0.5 : 1 }}>
                    <div className="grow">
                      <div className="title">{i.description} {i.installmentsCount > 1 && <Badge>{i.number}/{i.installmentsCount}</Badge>} {i.status === 'cancelled' && <Badge>Cancelada</Badge>}</div>
                      <div className="sub row wrap" style={{ gap: 8 }}><span>{formatDate(i.purchaseDate)}</span><CategoryChip category={store.category(i.categoryId)} /><PersonChip person={store.person(i.personId)} /></div>
                    </div>
                    <Money cents={i.amount} />
                    <IconButton icon="edit" label="Editar compra" onClick={() => openEdit({
                      source: 'purchase', id: i.purchaseId, kind: 'card_purchase', accountId: card.accountId, counterAccountId: null, cardId: card.id, amount: i.totalAmount, date: i.purchaseDate,
                      description: i.description, categoryId: i.categoryId, personId: i.personId, beneficiaryPersonId: null, funderPersonId: card.ownerPersonId, notes: null,
                      status: i.status, seriesId: null, invoiceId: null, purpose: null, installments: i.installmentsCount,
                    })} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 style={{ fontSize: 15, marginBottom: 6 }}>Pagamentos</h3>
            {!data.payments.length ? <p className="muted">Nenhum pagamento registrado.</p> : (
              <ul className="list">
                {data.payments.map((p) => (
                  <li key={p.id} className="list-row">
                    <div className="grow"><div className="title">{formatDate(p.date)}</div><div className="sub row wrap" style={{ gap: 8 }}><AccountChip account={store.account(p.accountId)} />{p.personId && <PersonChip person={store.person(p.personId)} />}</div></div>
                    <Money cents={p.amount} />
                    <IconButton icon="trash" label="Excluir pagamento" onClick={() => setDelPay(p.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {data && <PayInvoiceForm open={paying} invoice={data} card={card} onClose={() => setPaying(false)} onDone={reload} />}
      <Confirm open={delPay !== null} danger title="Excluir pagamento?" text="O valor volta para o saldo da conta e a fatura fica novamente em aberto." confirmLabel="Excluir"
        onClose={() => setDelPay(null)} onConfirm={async () => {
          try { await DEL(`/api/payments/${delPay}`); toast('success', 'Pagamento excluído'); await store.refresh(); reload(); } catch (e) { toast('error', (e as Error).message); }
          setDelPay(null);
        }} />
    </Sheet>
  );
}

function PayInvoiceForm({ open, invoice, card, onClose, onDone }: { open: boolean; invoice: Invoice; card: CardT; onClose: () => void; onDone: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState<number | null>(card.accountId);
  const [date, setDate] = useState(todayISO());
  const [personId, setPersonId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) { setAmount(toInput(invoice.remaining)); setAccountId(card.accountId); setDate(todayISO()); setPersonId(store.account(card.accountId)?.ownerPersonId ?? card.ownerPersonId); setError(null); }
  }, [open, invoice, card, store]);
  async function submit() {
    const m = moneyField(amount);
    if (m.error) { setError(m.error); return; }
    if (m.cents! > invoice.remaining) { setError('O valor excede o saldo em aberto.'); return; }
    setBusy(true); setError(null);
    try {
      await POST(`/api/invoices/${invoice.id}/payments`, { amount: m.cents, accountId, date, responsiblePersonId: personId });
      toast('success', 'Pagamento registrado');
      await store.refresh(); onDone(); onClose();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Erro inesperado'); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Pagar fatura" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit}>Confirmar pagamento</Button></>}>
      <div className="stack" style={{ gap: 14 }}>
        {error && <ErrorBox message={error} />}
        <Field label="Valor" hint={`Em aberto: ${formatBRL(invoice.remaining)} — pagamento parcial é permitido`}>{(id) => <MoneyInput id={id} value={amount} onChange={setAmount} large />}</Field>
        <Field label="Conta de pagamento">{(id) => <AccountSelect id={id} value={accountId} onChange={setAccountId} />}</Field>
        <Field label="Data">{(id) => <input id={id} type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Quem pagou">{(id) => <PersonSelect id={id} value={personId} onChange={setPersonId} />}</Field>
      </div>
    </Sheet>
  );
}

function CardForm({ open, card, onClose }: { open: boolean; card: CardT | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [f, setF] = useState({ name: '', institution: '', ownerPersonId: null as number | null, defaultUserPersonId: null as number | null, accountId: null as number | null, creditLimit: '', closingDay: 25, dueDay: 5, color: CARD_COLORS[0], active: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  useEffect(() => {
    if (!open) return;
    setErrors({}); setError(null);
    setF(card ? { name: card.name, institution: card.institution, ownerPersonId: card.ownerPersonId, defaultUserPersonId: card.defaultUserPersonId, accountId: card.accountId, creditLimit: toInput(card.creditLimit), closingDay: card.closingDay, dueDay: card.dueDay, color: card.color, active: card.active }
      : { name: '', institution: '', ownerPersonId: null, defaultUserPersonId: null, accountId: store.accounts.find((a) => a.active)?.id ?? null, creditLimit: '', closingDay: 25, dueDay: 5, color: CARD_COLORS[store.cards.length % CARD_COLORS.length], active: true });
  }, [open, card, store.accounts, store.cards.length]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  // owner / institution default from linked account
  useEffect(() => {
    if (card || !open) return;
    const a = store.account(f.accountId);
    if (a) setF((s) => ({ ...s, institution: s.institution || a.institution, ownerPersonId: s.ownerPersonId ?? a.ownerPersonId }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.accountId]);
  async function submit() {
    const errs: Record<string, string> = {};
    if (!f.name.trim()) errs.name = 'Informe um nome';
    if (!f.institution.trim()) errs.institution = 'Informe o banco';
    if (!f.accountId) errs.accountId = 'Selecione a conta vinculada';
    const lim = moneyField(f.creditLimit, { positive: false });
    if (lim.error) errs.creditLimit = lim.error;
    if (f.closingDay === f.dueDay) errs.dueDay = 'O vencimento deve ser diferente do fechamento';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      const body = { ...f, creditLimit: lim.cents };
      if (card) await PUT(`/api/cards/${card.id}`, body); else await POST('/api/cards', body);
      toast('success', card ? 'Cartão atualizado' : 'Cartão criado');
      await store.refresh(); onClose();
    } catch (e) {
      if (e instanceof ApiError) { setErrors(e.fields); setError(e.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  return (
    <Sheet open={open} title={card ? 'Editar cartão' : 'Novo cartão'} onClose={onClose}
      footer={<>{card && <Button variant="ghost" icon="trash" onClick={() => setDel(true)}>Excluir</Button>}<span style={{ flex: 1 }} /><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit}>Salvar</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {error && <div style={{ gridColumn: '1/-1' }}><ErrorBox message={error} /></div>}
        <Field label="Nome do cartão" error={errors.name}>{(id) => <input id={id} className="input" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Visa Bradesco" />}</Field>
        <Field label="Banco" error={errors.institution}>{(id) => <input id={id} className="input" value={f.institution} onChange={(e) => set('institution', e.target.value)} />}</Field>
        <Field label="Conta vinculada (pagamento)" error={errors.accountId} full>{(id) => <AccountSelect id={id} value={f.accountId} onChange={(v) => set('accountId', v)} />}</Field>
        <Field label="Titular" error={errors.ownerPersonId}>{(id) => <PersonSelect id={id} value={f.ownerPersonId} onChange={(v) => set('ownerPersonId', v)} emptyLabel="Sem titular" />}</Field>
        <Field label="Usuário padrão" hint="Sugerido nas compras" error={errors.defaultUserPersonId}>{(id) => <PersonSelect id={id} value={f.defaultUserPersonId} onChange={(v) => set('defaultUserPersonId', v)} emptyLabel="Nenhum" />}</Field>
        <Field label="Limite de crédito" error={errors.creditLimit} full>{(id) => <MoneyInput id={id} value={f.creditLimit} onChange={(v) => set('creditLimit', v)} />}</Field>
        <Field label="Dia de fechamento" error={errors.closingDay}>{(id) => <select id={id} className="input" value={f.closingDay} onChange={(e) => set('closingDay', Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select>}</Field>
        <Field label="Dia de vencimento" error={errors.dueDay}>{(id) => <select id={id} className="input" value={f.dueDay} onChange={(e) => set('dueDay', Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select>}</Field>
        <Field label="Cor" full>{() => (
          <div className="row wrap" style={{ gap: 6 }}>
            {CARD_COLORS.map((c) => <button key={c} type="button" aria-label={`Cor ${c}`} onClick={() => set('color', c)} style={{ width: 30, height: 30, borderRadius: 9, background: c, border: f.color === c ? '3px solid var(--accent)' : '2px solid transparent', cursor: 'pointer' }} />)}
          </div>
        )}</Field>
        {card && <label className="check" style={{ gridColumn: '1/-1' }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Cartão ativo</label>}
        <button type="submit" hidden />
      </form>
      <Confirm open={del} danger title="Excluir cartão?" text="Cartões com compras não podem ser excluídos — desative-os para preservar o histórico." confirmLabel="Excluir"
        onClose={() => setDel(false)} onConfirm={async () => {
          try { await DEL(`/api/cards/${card!.id}`); toast('success', 'Cartão excluído'); await store.refresh(); onClose(); navigate('cartoes'); } catch (e) { toast('error', (e as Error).message); }
          setDel(false);
        }} />
    </Sheet>
  );
}

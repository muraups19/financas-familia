import { useEffect, useState } from 'react';
import { GET, DEL, PATCH, qs } from '../lib/api.ts';
import { useLoad, useStore } from '../lib/store.tsx';
import { useEntry } from '../lib/entry.tsx';
import { useToast } from '../lib/toast.tsx';
import type { Route } from '../lib/router.ts';
import type { Movement } from '../lib/types.ts';
import { Card, Money, Spinner, ErrorBox, Empty, Button, IconButton, Confirm, PersonChip, Segmented, Badge } from '../components/ui.tsx';
import { Icon } from '../components/Icon.tsx';
import { PeriodPicker, usePeriod, AccountChip, CategoryChip, StatusBadge, PersonSelect, AccountSelect, CategorySelect } from '../components/bits.tsx';
import { formatDate } from '../../../shared/dates.ts';
import { TRANSFER_PURPOSE_LABELS, type TransferPurpose } from '../../../shared/constants.ts';

const PAGE = 100;

export function kindVisual(m: Movement): { icon: string; cls: string; label: string } {
  if (m.source === 'transfer') return { icon: 'swap', cls: 'kind-transfer', label: 'Transferência' };
  if (m.source === 'purchase') return { icon: 'card', cls: 'kind-card', label: 'Compra no cartão' };
  if (m.kind === 'card_payment') return { icon: 'receipt', cls: 'kind-transfer', label: 'Pagamento de fatura' };
  if (m.kind === 'income') return { icon: 'arrowDown', cls: 'kind-income', label: 'Receita' };
  return { icon: 'arrowUp', cls: 'kind-expense', label: 'Despesa' };
}

export function MovementsPage({ route }: { route: Route }) {
  const store = useStore();
  const toast = useToast();
  const { openNew, openEdit } = useEntry();
  const [period, setPeriod] = usePeriod();
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [accountId, setAccountId] = useState<number | null>(Number(route.query.get('conta')) || null);
  const [personId, setPersonId] = useState<number | null>(Number(route.query.get('pessoa')) || null);
  const [unassigned, setUnassigned] = useState(false);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [confirm, setConfirm] = useState<{ m: Movement; action: 'delete' | 'cancel' } | null>(null);
  const [scope, setScope] = useState<'one' | 'future'>('one');
  useEffect(() => { const t = setTimeout(() => setDebouncedQ(q), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => setLimit(PAGE), [period.from, period.to, debouncedQ, kind, status, accountId, personId, categoryId, unassigned]);

  const { data, error, loading, reload } = useLoad(() => GET<{ items: Movement[]; hasMore: boolean; totals: { income: number; expense: number } }>('/api/movements' + qs({
    from: period.from, to: period.to, q: debouncedQ, kind, status, accountId, personId: unassigned ? 0 : personId, categoryId, limit,
  })), [period.from, period.to, debouncedQ, kind, status, accountId, personId, categoryId, unassigned, limit]);

  async function doAction() {
    if (!confirm) return;
    const { m, action } = confirm;
    try {
      if (action === 'cancel') {
        const path = m.source === 'transfer' ? `/api/transfers/${m.id}/status` : m.source === 'purchase' ? `/api/purchases/${m.id}/status` : `/api/transactions/${m.id}/status`;
        await PATCH(path, { status: m.status === 'cancelled' ? 'confirmed' : 'cancelled' });
        toast('success', m.status === 'cancelled' ? 'Lançamento reativado' : 'Lançamento cancelado');
      } else {
        const path = m.source === 'transfer' ? `/api/transfers/${m.id}` : m.source === 'purchase' ? `/api/purchases/${m.id}` : m.kind === 'card_payment' ? `/api/payments/${m.id}` : `/api/transactions/${m.id}`;
        await DEL(path + (m.seriesId && scope === 'future' ? '?scope=future' : ''));
        toast('success', 'Lançamento excluído');
      }
      await store.refresh();
    } catch (e) { toast('error', (e as Error).message); }
    setConfirm(null);
  }

  async function confirmPending(m: Movement) {
    try {
      await PATCH(m.source === 'transfer' ? `/api/transfers/${m.id}/status` : `/api/transactions/${m.id}/status`, { status: 'confirmed' });
      toast('success', 'Lançamento confirmado');
      await store.refresh();
    } catch (e) { toast('error', (e as Error).message); }
  }

  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <div><h1>Lançamentos</h1><p>Receitas, despesas, transferências e compras no cartão</p></div>
        <div className="page-actions hide-mobile"><Button variant="primary" icon="plus" onClick={() => openNew({ accountId: accountId ?? undefined })}>Novo</Button></div>
      </div>

      <div className="filters" role="search">
        <PeriodPicker value={period} onChange={setPeriod} />
        <input className="input input-sm" type="search" placeholder="Buscar descrição…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" style={{ minWidth: 170 }} />
        <select className="input input-sm" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tipo">
          <option value="">Todos os tipos</option><option value="expense">Despesas</option><option value="income">Receitas</option>
          <option value="transfer">Transferências</option><option value="card_purchase">Compras no cartão</option><option value="card_payment">Pagamentos de fatura</option>
        </select>
        <AccountSelect className="input input-sm" value={accountId} onChange={setAccountId} emptyLabel="Todas as contas" />
        <select className="input input-sm" aria-label="Pessoa" value={unassigned ? 'none' : personId ?? ''} onChange={(e) => {
          if (e.target.value === 'none') { setUnassigned(true); setPersonId(null); } else { setUnassigned(false); setPersonId(Number(e.target.value) || null); }
        }}>
          <option value="">Todas as pessoas</option><option value="none">Sem pessoa atribuída</option>
          {store.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <CategorySelect className="input input-sm" value={categoryId} onChange={setCategoryId} emptyLabel="Todas as categorias" />
        <select className="input input-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Todos os status</option><option value="confirmed">Confirmados</option><option value="pending">Pendentes</option><option value="cancelled">Cancelados</option>
        </select>
      </div>

      {error && <ErrorBox message={error} onRetry={reload} />}
      <Card pad={false}>
        {!data ? <Spinner /> : !items.length ? (
          <Empty icon="list" title="Nenhum lançamento encontrado" text="Ajuste os filtros ou registre um novo lançamento." action={<Button variant="primary" icon="plus" onClick={() => openNew()}>Novo lançamento</Button>} />
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead><tr>
                <th style={{ width: 44 }} /><th>Descrição</th><th>Data</th><th>Categoria</th><th>Conta / cartão</th><th>Quem gastou</th><th>Titular (financiou)</th><th>Status</th><th className="right">Valor</th><th />
              </tr></thead>
              <tbody>
                {items.map((m) => {
                  const v = kindVisual(m);
                  const isTransfer = m.source === 'transfer';
                  const sign = m.kind === 'income' ? 'income' : isTransfer || m.kind === 'card_payment' ? undefined : 'expense';
                  return (
                    <tr key={`${m.source}-${m.id}`} className={m.status === 'cancelled' ? 'cancelled' : ''}>
                      <td data-m="icon"><span className={`kind-icon ${v.cls}`} title={v.label}><Icon name={v.icon} size={16} /></span></td>
                      <td data-m="main">
                        <div className="desc">{m.description}</div>
                        <div className="desc-sub">
                          {isTransfer && <Badge tone="info">{TRANSFER_PURPOSE_LABELS[m.purpose as TransferPurpose]}</Badge>}
                          {m.installments && m.installments > 1 && <Badge>{m.installments}x</Badge>}
                          {m.seriesId && <span title="Recorrente"><Icon name="repeat" size={12} /></span>}
                          {m.notes && <span className="muted" title={m.notes}>{m.notes.slice(0, 40)}{m.notes.length > 40 ? '…' : ''}</span>}
                          <span className="only-mobile">{formatDate(m.date)}</span>
                        </div>
                      </td>
                      <td data-m="hide" className="num">{formatDate(m.date)}</td>
                      <td data-m="hide">{m.kind === 'income' || m.kind === 'expense' || m.source === 'purchase' ? <CategoryChip category={store.category(m.categoryId)} /> : <span className="muted">—</span>}</td>
                      <td data-m="meta">
                        {isTransfer ? <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}><AccountChip account={store.account(m.accountId)} /><Icon name="chevronRight" size={14} /><AccountChip account={store.account(m.counterAccountId)} /></span>
                          : m.cardId ? <AccountChip card={store.card(m.cardId)} /> : <AccountChip account={store.account(m.accountId)} />}
                      </td>
                      <td data-m="hide">
                        {isTransfer ? <span className="stack" style={{ gap: 2 }}><PersonChip person={store.person(m.personId)} empty="—" />{m.beneficiaryPersonId && <span className="small muted">para {store.person(m.beneficiaryPersonId)?.name}</span>}</span>
                          : <PersonChip person={store.person(m.personId)} />}
                      </td>
                      <td data-m="hide">{m.kind === 'expense' || m.source === 'purchase' ? <PersonChip person={store.person(m.funderPersonId)} empty="—" /> : <span className="muted">—</span>}</td>
                      <td data-m="hide"><StatusBadge status={m.status} /></td>
                      <td data-m="amount" className="right">
                        <Money cents={m.amount} sign={sign} />
                        {m.status !== 'confirmed' && <div className="only-mobile"><StatusBadge status={m.status} /></div>}
                      </td>
                      <td data-m="actions">
                        <div className="row-actions">
                          {m.status === 'pending' && <IconButton icon="check" label="Confirmar" onClick={() => confirmPending(m)} />}
                          {m.kind !== 'card_payment' && <IconButton icon="edit" label="Editar" onClick={() => openEdit(m)} />}
                          {m.kind !== 'card_payment' && <IconButton icon="ban" label={m.status === 'cancelled' ? 'Reativar' : 'Cancelar'} onClick={() => setConfirm({ m, action: 'cancel' })} />}
                          <IconButton icon="trash" label="Excluir" onClick={() => { setScope('one'); setConfirm({ m, action: 'delete' }); }} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="table-foot">
              <span className="muted">{items.length} lançamentos{loading ? ' · atualizando…' : ''}</span>
              <span className="row wrap" style={{ gap: 14 }}>
                <span>Receitas <Money cents={data.totals.income} className="pos" /></span>
                <span>Despesas <Money cents={data.totals.expense} className="neg" /></span>
                <span className="muted small">totais do período: parcelas de cartão contam no vencimento da fatura; transferências não entram</span>
              </span>
              {data.hasMore && <Button size="sm" onClick={() => setLimit(limit + PAGE)}>Carregar mais</Button>}
            </div>
          </div>
        )}
      </Card>

      <Confirm open={!!confirm} danger={confirm?.action === 'delete'}
        title={confirm?.action === 'delete' ? 'Excluir lançamento?' : confirm?.m.status === 'cancelled' ? 'Reativar lançamento?' : 'Cancelar lançamento?'}
        text={confirm?.action === 'delete'
          ? (confirm.m.source === 'transfer' ? 'A saída e a entrada vinculadas serão excluídas juntas. Os saldos serão recalculados.' : 'Os saldos e relatórios serão recalculados. Esta ação não pode ser desfeita.')
          : 'Lançamentos cancelados ficam no histórico, mas não afetam saldos nem relatórios.'}
        confirmLabel={confirm?.action === 'delete' ? 'Excluir' : 'Confirmar'} onClose={() => setConfirm(null)} onConfirm={doAction}>
        {confirm?.action === 'delete' && confirm.m.seriesId && (
          <Segmented value={scope} onChange={setScope} options={[{ value: 'one', label: 'Somente este' }, { value: 'future', label: 'Este e os próximos' }]} />
        )}
      </Confirm>
    </>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Sheet, Button, Field, Segmented, ErrorBox } from '../components/ui.tsx';
import { AccountSelect, CategorySelect, PersonSelect, MoneyInput, toInput } from '../components/bits.tsx';
import { useStore } from '../lib/store.tsx';
import { useToast } from '../lib/toast.tsx';
import { POST, PUT, ApiError } from '../lib/api.ts';
import type { Movement } from '../lib/types.ts';
import { moneyField } from '../../../shared/validation.ts';
import { todayISO, formatDate, monthLabel } from '../../../shared/dates.ts';
import { formatBRL, splitInstallments } from '../../../shared/money.ts';
import { installmentInvoices } from '../../../shared/billing.ts';
import { TRANSFER_PURPOSES, TRANSFER_PURPOSE_LABELS, RECURRENCE_LABELS, MAX_INSTALLMENTS, type TransferPurpose, type RecurrenceFrequency } from '../../../shared/constants.ts';

export type EntryKind = 'expense' | 'income' | 'transfer' | 'purchase';

export interface EntryPreset { kind?: EntryKind; accountId?: number; cardId?: number; purpose?: TransferPurpose; beneficiaryPersonId?: number }

interface Props { open: boolean; onClose: () => void; editing?: Movement | null; preset?: EntryPreset }

const KIND_OPTIONS: { value: EntryKind; label: string }[] = [
  { value: 'expense', label: 'Despesa' }, { value: 'income', label: 'Receita' }, { value: 'transfer', label: 'Transferência' }, { value: 'purchase', label: 'Cartão' },
];

function kindOf(m: Movement): EntryKind {
  if (m.source === 'transfer') return 'transfer';
  if (m.source === 'purchase') return 'purchase';
  return m.kind as EntryKind;
}

export function EntryForm({ open, onClose, editing, preset }: Props) {
  const store = useStore();
  const toast = useToast();
  const [kind, setKind] = useState<EntryKind>('expense');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState<number | null>(null);
  const [toAccountId, setToAccountId] = useState<number | null>(null);
  const [cardId, setCardId] = useState<number | null>(null);
  const [installments, setInstallments] = useState(1);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [personId, setPersonId] = useState<number | null>(null);
  const [personTouched, setPersonTouched] = useState(false);
  const [beneficiaryId, setBeneficiaryId] = useState<number | null>(null);
  const [beneficiaryTouched, setBeneficiaryTouched] = useState(false);
  const [purpose, setPurpose] = useState<TransferPurpose>('internal');
  const [status, setStatus] = useState('confirmed');
  const [notes, setNotes] = useState('');
  const [repeat, setRepeat] = useState(false);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('monthly');
  const [occurrences, setOccurrences] = useState(12);
  const [scope, setScope] = useState<'one' | 'future'>('one');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  // reset when opened
  useEffect(() => {
    if (!open) return;
    setResetKey((k) => k + 1);
    setErrors({}); setError(null); setRepeat(false); setScope('one'); setPersonTouched(!!editing); setBeneficiaryTouched(!!editing);
    if (editing) {
      const k = kindOf(editing);
      setKind(k);
      setAmount(toInput(editing.amount)); setDescription(editing.description); setDate(editing.date);
      setAccountId(editing.accountId); setToAccountId(editing.counterAccountId); setCardId(editing.cardId);
      setInstallments(editing.installments ?? 1); setCategoryId(editing.categoryId); setPersonId(editing.personId);
      setBeneficiaryId(editing.beneficiaryPersonId); setPurpose((editing.purpose as TransferPurpose) ?? 'general');
      setStatus(editing.status === 'cancelled' && k === 'purchase' ? 'confirmed' : editing.status); setNotes(editing.notes ?? '');
    } else {
      const firstAcc = store.accounts.find((a) => a.active)?.id ?? null;
      setKind(preset?.kind ?? 'expense');
      setAmount(''); setDescription(''); setDate(todayISO());
      setAccountId(preset?.accountId ?? firstAcc); setToAccountId(null);
      setCardId(preset?.cardId ?? store.cards.find((c) => c.active)?.id ?? null);
      setInstallments(1); setCategoryId(null); setPersonId(null); setBeneficiaryId(preset?.beneficiaryPersonId ?? null);
      setPurpose(preset?.purpose ?? 'internal'); setStatus('confirmed'); setNotes('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  const account = store.account(accountId);
  const toAccount = store.account(toAccountId);
  const card = store.card(cardId);

  // Suggest (never force) the responsible person
  const suggestion = useMemo(() => {
    if (kind === 'purchase') {
      const p = card?.defaultUserPersonId ?? card?.ownerPersonId ?? null;
      return { id: p, why: card?.defaultUserPersonId ? 'usuário padrão do cartão' : 'titular do cartão' };
    }
    if (kind === 'transfer') return { id: account?.ownerPersonId ?? null, why: 'titular da conta de origem' };
    return { id: account?.suggestedPersonId ?? null, why: account?.usageMode === 'exclusive' ? 'usuária exclusiva da conta' : 'usuário padrão da conta' };
  }, [kind, account, card]);

  // re-applied on every open (resetKey) so a reopened form on the same account still gets its suggestion
  useEffect(() => { if (!personTouched) setPersonId(suggestion.id); }, [suggestion.id, personTouched, resetKey]);

  // For coverage transfers, suggest the beneficiary as the destination account's usual user
  useEffect(() => {
    if (kind === 'transfer' && !beneficiaryTouched && (purpose === 'expense_coverage')) setBeneficiaryId(toAccount?.suggestedPersonId ?? null);
  }, [kind, purpose, toAccount, beneficiaryTouched, resetKey]);

  // Auto-pick a purpose from ownership
  useEffect(() => {
    if (editing || kind !== 'transfer' || !account || !toAccount) return;
    if (purpose === 'internal' || purpose === 'between_people') {
      setPurpose(account.ownerPersonId && account.ownerPersonId === toAccount.ownerPersonId ? 'internal' : 'between_people');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id, toAccount?.id, kind]);

  const amountCents = moneyField(amount).cents;
  const schedule = useMemo(() => {
    if (kind !== 'purchase' || !card || !amountCents || installments < 1) return [];
    const periods = installmentInvoices({ closingDay: card.closingDay, dueDay: card.dueDay }, date, installments);
    const vals = splitInstallments(amountCents, installments);
    return periods.map((p, i) => ({ ...p, amount: vals[i] }));
  }, [kind, card, amountCents, installments, date]);

  const isEdit = !!editing;
  const inSeries = !!editing?.seriesId;

  async function submit() {
    const errs: Record<string, string> = {};
    const m = moneyField(amount);
    if (m.error) errs[kind === 'purchase' ? 'totalAmount' : 'amount'] = m.error;
    if (!date) errs.date = 'Informe uma data';
    if (kind !== 'transfer' && !description.trim()) errs.description = 'Informe uma descrição';
    if (kind === 'purchase' && !cardId) errs.cardId = 'Selecione o cartão';
    if (kind !== 'purchase' && !accountId) errs[kind === 'transfer' ? 'fromAccountId' : 'accountId'] = 'Selecione a conta';
    if (kind === 'transfer' && !toAccountId) errs.toAccountId = 'Selecione a conta de destino';
    if (kind === 'transfer' && accountId && accountId === toAccountId) errs.toAccountId = 'Escolha contas diferentes';
    if (kind === 'transfer' && (purpose === 'expense_coverage' || purpose === 'reimbursement') && !beneficiaryId) errs.beneficiaryPersonId = 'Informe a pessoa';
    if (kind === 'transfer' && purpose === 'reimbursement' && !personId) errs.responsiblePersonId = 'Informe quem paga';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    const recurrence = !isEdit && repeat && kind !== 'purchase' ? { frequency, occurrences } : undefined;
    setBusy(true); setError(null);
    try {
      if (kind === 'purchase') {
        const body = { cardId, description, totalAmount: m.cents, installmentsCount: installments, purchaseDate: date, categoryId, responsiblePersonId: personId, notes };
        if (isEdit) await PUT(`/api/purchases/${editing!.id}`, body); else await POST('/api/purchases', body);
      } else if (kind === 'transfer') {
        const body = { fromAccountId: accountId, toAccountId, amount: m.cents, date, description, purpose, responsiblePersonId: personId, beneficiaryPersonId: beneficiaryId, status, notes, recurrence, scope };
        if (isEdit) await PUT(`/api/transfers/${editing!.id}`, body); else await POST('/api/transfers', body);
      } else {
        const body = { kind, accountId, amount: m.cents, date, description, categoryId, responsiblePersonId: personId, status, notes, recurrence, scope };
        if (isEdit) await PUT(`/api/transactions/${editing!.id}`, body); else await POST('/api/transactions', body);
      }
      toast('success', isEdit ? 'Lançamento atualizado' : recurrence ? `${occurrences} lançamentos criados` : 'Lançamento registrado');
      await store.refresh();
      onClose();
    } catch (e) {
      if (e instanceof ApiError) { setErrors(e.fields); setError(e.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }

  const title = isEdit ? 'Editar lançamento' : 'Novo lançamento';
  const noAccounts = store.accounts.filter((a) => a.active).length === 0;

  return (
    <Sheet open={open} title={title} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit} disabled={noAccounts}>{isEdit ? 'Salvar' : 'Registrar'}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="stack" style={{ gap: 14 }}>
        {!isEdit && (
          <div className="segmented kind" role="tablist" style={{ width: '100%' }}>
            {KIND_OPTIONS.map((o) => (
              <button key={o.value} type="button" role="tab" data-kind={o.value} className={kind === o.value ? 'active' : ''} aria-selected={kind === o.value} style={{ flex: 1 }}
                onClick={() => { setKind(o.value); setCategoryId(null); setPersonTouched(false); }}>{o.label}</button>
            ))}
          </div>
        )}
        {noAccounts && <ErrorBox message="Cadastre uma conta antes de registrar lançamentos." />}
        {error && <ErrorBox message={error} />}

        <Field label={kind === 'purchase' ? 'Valor total da compra' : 'Valor'} error={errors.amount || errors.totalAmount}>
          {(id) => <MoneyInput id={id} value={amount} onChange={setAmount} large />}
        </Field>

        <div className="form-grid">
          <Field label="Descrição" error={errors.description} full>
            {(id) => <input id={id} className="input" value={description} maxLength={120} onChange={(e) => setDescription(e.target.value)} placeholder={kind === 'transfer' ? 'Transferência' : 'Ex.: Mercado'} />}
          </Field>
          <Field label={kind === 'purchase' ? 'Data da compra' : 'Data'} error={errors.date || errors.purchaseDate}>
            {(id) => <input id={id} type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>

          {kind === 'purchase' ? (
            <>
              <Field label="Cartão" error={errors.cardId}>
                {(id) => (
                  <select id={id} className="input" value={cardId ?? ''} onChange={(e) => setCardId(Number(e.target.value) || null)}>
                    <option value="" disabled>Selecione…</option>
                    {store.cards.filter((c) => c.active || c.id === cardId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Parcelas" error={errors.installmentsCount}>
                {(id) => (
                  <select id={id} className="input" value={installments} onChange={(e) => setInstallments(Number(e.target.value))}>
                    {Array.from({ length: MAX_INSTALLMENTS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? 'À vista' : `${n}x${amountCents ? ' de ' + formatBRL(Math.floor(amountCents / n)) : ''}`}</option>)}
                  </select>
                )}
              </Field>
            </>
          ) : kind === 'transfer' ? (
            <>
              <Field label="De (origem)" error={errors.fromAccountId}>{(id) => <AccountSelect id={id} value={accountId} onChange={setAccountId} />}</Field>
              <Field label="Para (destino)" error={errors.toAccountId}>{(id) => <AccountSelect id={id} value={toAccountId} onChange={setToAccountId} exclude={accountId} />}</Field>
              <Field label="Tipo de transferência" error={errors.purpose}>
                {(id) => (
                  <select id={id} className="input" value={purpose} onChange={(e) => setPurpose(e.target.value as TransferPurpose)}>
                    {TRANSFER_PURPOSES.map((p) => <option key={p} value={p}>{TRANSFER_PURPOSE_LABELS[p]}</option>)}
                  </select>
                )}
              </Field>
            </>
          ) : (
            <Field label="Conta" error={errors.accountId}>{(id) => <AccountSelect id={id} value={accountId} onChange={setAccountId} />}</Field>
          )}

          <Field label={kind === 'transfer' ? (purpose === 'reimbursement' ? 'Quem paga' : 'Quem enviou / financiou') : 'Responsável pelo gasto'} error={errors.responsiblePersonId}
            hint={suggestion.id && personId === suggestion.id ? `Sugerido: ${suggestion.why}` : suggestion.id ? <button type="button" className="btn-link" onClick={() => { setPersonId(suggestion.id); setPersonTouched(false); }}>Usar sugestão: {store.person(suggestion.id)?.name}</button> : undefined}>
            {(id) => <PersonSelect id={id} value={personId} onChange={(v) => { setPersonId(v); setPersonTouched(true); }} />}
          </Field>

          {kind === 'transfer' && purpose !== 'internal' && (
            <Field label={purpose === 'expense_coverage' ? 'Despesas de quem?' : purpose === 'reimbursement' ? 'Quem recebe' : 'Beneficiário (opcional)'} error={errors.beneficiaryPersonId}>
              {(id) => <PersonSelect id={id} value={beneficiaryId} onChange={(v) => { setBeneficiaryId(v); setBeneficiaryTouched(true); }} />}
            </Field>
          )}

          {(kind === 'expense' || kind === 'income' || kind === 'purchase') && (
            <Field label="Categoria" error={errors.categoryId}>{(id) => <CategorySelect id={id} kind={kind === 'income' ? 'income' : 'expense'} value={categoryId} onChange={setCategoryId} />}</Field>
          )}

          {kind !== 'purchase' && (
            <Field label="Status">
              {(id) => (
                <select id={id} className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="confirmed">Confirmado</option><option value="pending">Pendente</option><option value="cancelled">Cancelado</option>
                </select>
              )}
            </Field>
          )}

          <Field label="Observações" full>{(id) => <textarea id={id} className="input" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        </div>

        {kind === 'transfer' && account && toAccount && (
          <div className="callout"><span>ℹ️</span><span>
            Saída de <b>{account.institution}</b> e entrada em <b>{toAccount.institution}</b> são registradas juntas e <b>não contam como receita nem despesa</b>.
            {purpose === 'expense_coverage' && account.ownerPersonId === toAccount.ownerPersonId && ' Como as duas contas têm o mesmo titular, as despesas pagas na conta de destino já aparecem como financiadas por ele(a) em "Quem deve a quem?".'}
          </span></div>
        )}

        {kind === 'purchase' && schedule.length > 0 && (
          <div className="card" style={{ padding: 14, boxShadow: 'none' }}>
            <div className="row-between small" style={{ marginBottom: 8 }}><b>Distribuição nas faturas</b><span className="muted">despesa reconhecida no vencimento</span></div>
            <ul className="list small" style={{ maxHeight: 180, overflow: 'auto' }}>
              {schedule.map((s, i) => (
                <li key={s.referenceMonth} className="list-row" style={{ padding: '6px 0' }}>
                  <span className="grow">{i + 1}/{schedule.length} · fatura de <b>{monthLabel(s.referenceMonth, true)}</b> <span className="muted">(vence {formatDate(s.dueDate)})</span></span>
                  <span className="money">{formatBRL(s.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!isEdit && kind !== 'purchase' && (
          <div className="stack" style={{ gap: 8 }}>
            <label className="check"><input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} /> Repetir este lançamento</label>
            {repeat && (
              <div className="form-grid">
                <Field label="Frequência">{(id) => (
                  <select id={id} className="input" value={frequency} onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}>
                    {Object.entries(RECURRENCE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>)}
                </Field>
                <Field label="Quantidade de vezes" error={errors.occurrences} hint="Ocorrências futuras ficam pendentes">
                  {(id) => <input id={id} type="number" className="input" min={2} max={60} value={occurrences} onChange={(e) => setOccurrences(Math.max(2, Math.min(60, Number(e.target.value) || 2)))} />}
                </Field>
              </div>
            )}
          </div>
        )}
        {isEdit && inSeries && kind !== 'purchase' && (
          <Field label="Aplicar alteração em">
            {() => <Segmented value={scope} onChange={setScope} options={[{ value: 'one', label: 'Somente este' }, { value: 'future', label: 'Este e os próximos' }]} />}
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

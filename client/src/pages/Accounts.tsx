import { useEffect, useState } from 'react';
import { POST, PUT, DEL, ApiError } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { useToast } from '../lib/toast.tsx';
import { useEntry } from '../lib/entry.tsx';
import { navigate } from '../lib/router.ts';
import type { Account } from '../lib/types.ts';
import { Button, Sheet, Field, ErrorBox, Empty, Money, Avatar, Badge, Confirm, IconButton, Segmented } from '../components/ui.tsx';
import { PersonSelect, MoneyInput, toInput } from '../components/bits.tsx';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, USAGE_MODE_LABELS, PALETTE, type UsageMode } from '../../../shared/constants.ts';
import { moneyField } from '../../../shared/validation.ts';
import { todayISO, formatDate } from '../../../shared/dates.ts';
import { formatBRL } from '../../../shared/money.ts';

export function AccountsPage() {
  const store = useStore();
  const { openNew } = useEntry();
  const toast = useToast();
  const [editing, setEditing] = useState<Account | null | 'new'>(null);
  const [del, setDel] = useState<Account | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const list = store.accounts.filter((a) => a.active || showInactive);
  const total = store.accounts.filter((a) => a.active).reduce((s, a) => s + a.balance, 0);

  return (
    <>
      <div className="page-head">
        <div><h1>Contas</h1><p>Saldo total em contas ativas: <b className="money">{formatBRL(total)}</b></p></div>
        <div className="page-actions">
          {store.accounts.some((a) => !a.active) && <Button variant="ghost" size="sm" onClick={() => setShowInactive(!showInactive)}>{showInactive ? 'Ocultar inativas' : 'Mostrar inativas'}</Button>}
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Nova conta</Button>
        </div>
      </div>
      {!list.length ? (
        <Empty icon="bank" title="Nenhuma conta cadastrada" text="Cadastre contas correntes, poupanças, carteiras digitais, dinheiro ou investimentos. Defina o titular e quem usa cada conta."
          action={<Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Cadastrar conta</Button>} />
      ) : (
        <div className="tiles">
          {list.map((a) => {
            const owner = store.person(a.ownerPersonId);
            return (
              <article key={a.id} className={`tile ${a.active ? '' : 'inactive'}`}>
                <div className="tile-head">
                  <span className="tile-logo" style={{ background: a.color }}>{a.icon || a.institution.slice(0, 2).toUpperCase()}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="tile-title">{a.institution}</div>
                    <div className="tile-sub">{a.name} · {ACCOUNT_TYPE_LABELS[a.type as keyof typeof ACCOUNT_TYPE_LABELS]}</div>
                  </div>
                  {!a.active && <Badge>Inativa</Badge>}
                  <IconButton icon="edit" label="Editar conta" onClick={() => setEditing(a)} />
                </div>
                <div>
                  <div className={`tile-balance ${a.balance < 0 ? 'neg' : ''}`}>{formatBRL(a.balance)}</div>
                  {a.projectedBalance !== a.balance && <div className="small muted">Previsto com pendentes: {formatBRL(a.projectedBalance)}</div>}
                </div>
                <dl className="tile-meta">
                  <dt>Titular</dt><dd>{owner ? <span className="person-chip"><Avatar person={owner} size={20} />{owner.name}</span> : <span className="muted">Sem titular</span>}</dd>
                  <dt>Uso</dt>
                  <dd>
                    {a.usageMode === 'none' ? <span className="muted">{USAGE_MODE_LABELS.none}</span> : a.users.map((u) => {
                      const p = store.person(u.personId);
                      return <span key={u.personId} className="person-chip" title={u.isDefault ? 'Usuário padrão' : undefined}><Avatar person={p} size={20} />{p?.name}{u.isDefault && a.usageMode === 'shared' ? ' ★' : ''}</span>;
                    })}
                  </dd>
                  <dt>Saldo inicial</dt><dd className="num">{formatBRL(a.initialBalance)} em {formatDate(a.initialBalanceDate)}</dd>
                </dl>
                <div className="tile-actions">
                  <Button size="sm" icon="plus" onClick={() => openNew({ accountId: a.id })} disabled={!a.active}>Lançar</Button>
                  <Button size="sm" variant="ghost" icon="list" onClick={() => navigate(`lancamentos?conta=${a.id}`)}>Extrato</Button>
                  <span style={{ flex: 1 }} />
                  <IconButton icon="trash" label="Excluir conta" onClick={() => setDel(a)} />
                </div>
              </article>
            );
          })}
        </div>
      )}
      <AccountForm open={editing !== null} account={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      <Confirm open={!!del} danger title="Excluir conta?" confirmLabel="Excluir"
        text={del?.transactionCount ? 'Esta conta tem lançamentos. Para preservar o histórico, desative-a em vez de excluir.' : 'A conta será removida permanentemente.'}
        onClose={() => setDel(null)} onConfirm={async () => {
          try { await DEL(`/api/accounts/${del!.id}`); toast('success', 'Conta excluída'); await store.refresh(); } catch (e) { toast('error', (e as Error).message); }
          setDel(null);
        }} />
    </>
  );
}

function AccountForm({ open, account, onClose }: { open: boolean; account: Account | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const blank = { institution: '', name: '', type: 'checking', ownerPersonId: null as number | null, usageMode: 'exclusive' as UsageMode, userIds: [] as number[], defaultUserId: null as number | null,
    initialBalance: '', initialBalanceDate: todayISO(), color: PALETTE[0], icon: '', active: true };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setErrors({}); setError(null);
    setF(account ? {
      institution: account.institution, name: account.name, type: account.type, ownerPersonId: account.ownerPersonId, usageMode: account.usageMode,
      userIds: account.users.map((u) => u.personId), defaultUserId: account.users.find((u) => u.isDefault)?.personId ?? null,
      initialBalance: toInput(account.initialBalance), initialBalanceDate: account.initialBalanceDate, color: account.color, icon: account.icon ?? '', active: account.active,
    } : { ...blank, color: PALETTE[store.accounts.length % PALETTE.length] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const toggleUser = (id: number) => {
    if (f.usageMode === 'exclusive') { set('userIds', [id]); return; }
    set('userIds', f.userIds.includes(id) ? f.userIds.filter((x) => x !== id) : [...f.userIds, id]);
  };

  async function submit() {
    const errs: Record<string, string> = {};
    if (!f.institution.trim()) errs.institution = 'Informe o banco/instituição';
    if (!f.name.trim()) errs.name = 'Informe um nome';
    const bal = f.initialBalance.trim() ? moneyField(f.initialBalance, { positive: false, allowNegative: true }) : { cents: 0 };
    if ('error' in bal && bal.error) errs.initialBalance = bal.error;
    if (f.usageMode === 'exclusive' && f.userIds.length !== 1) errs.userIds = 'Escolha a pessoa que usa a conta';
    if (f.usageMode === 'shared' && f.userIds.length < 1) errs.userIds = 'Escolha ao menos uma pessoa';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = { ...f, initialBalance: bal.cents ?? 0, userIds: f.usageMode === 'none' ? [] : f.userIds, defaultUserId: f.usageMode === 'shared' ? f.defaultUserId : null, icon: f.icon || null };
    setBusy(true); setError(null);
    try {
      if (account) await PUT(`/api/accounts/${account.id}`, body); else await POST('/api/accounts', body);
      toast('success', account ? 'Conta atualizada' : 'Conta criada');
      await store.refresh();
      onClose();
    } catch (e) {
      if (e instanceof ApiError) { setErrors(e.fields); setError(e.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }

  const activePeople = store.people.filter((p) => p.active || f.userIds.includes(p.id));
  return (
    <Sheet open={open} title={account ? 'Editar conta' : 'Nova conta'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit}>Salvar</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {error && <div className="full" style={{ gridColumn: '1/-1' }}><ErrorBox message={error} /></div>}
        <Field label="Banco / instituição" error={errors.institution}>{(id) => <input id={id} className="input" value={f.institution} onChange={(e) => set('institution', e.target.value)} placeholder="Sicredi" />}</Field>
        <Field label="Nome da conta" error={errors.name}>{(id) => <input id={id} className="input" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Conta pessoal" />}</Field>
        <Field label="Tipo" error={errors.type}>{(id) => (
          <select id={id} className="input" value={f.type} onChange={(e) => set('type', e.target.value)}>
            {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>)}
          </select>)}
        </Field>
        <Field label="Titular (dono legal)" error={errors.ownerPersonId} hint="Quem é dono da conta">{(id) => <PersonSelect id={id} value={f.ownerPersonId} onChange={(v) => set('ownerPersonId', v)} emptyLabel="Sem titular" />}</Field>

        <div className="form-section">Quem usa a conta</div>
        <Field label="Modo de uso" full error={errors.usageMode}>{() => (
          <Segmented value={f.usageMode} onChange={(v) => { set('usageMode', v); if (v === 'exclusive') set('userIds', f.userIds.slice(0, 1)); }}
            options={[{ value: 'exclusive', label: 'Exclusivo' }, { value: 'shared', label: 'Compartilhado' }, { value: 'none', label: 'Sem usuário fixo' }]} />
        )}</Field>
        {f.usageMode !== 'none' && (
          <Field label={f.usageMode === 'exclusive' ? 'Pessoa que usa' : 'Pessoas que usam'} full error={errors.userIds}
            hint="O usuário é sugerido automaticamente ao lançar — sempre pode ser alterado.">
            {() => activePeople.length ? (
              <div className="row wrap" style={{ gap: 8 }}>
                {activePeople.map((p) => {
                  const on = f.userIds.includes(p.id);
                  return (
                    <button type="button" key={p.id} onClick={() => toggleUser(p.id)} className={`btn btn-sm ${on ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={on}>
                      <Avatar person={p} size={18} /> {p.name}
                    </button>
                  );
                })}
              </div>
            ) : <span className="muted small">Cadastre pessoas primeiro.</span>}
          </Field>
        )}
        {f.usageMode === 'shared' && f.userIds.length > 0 && (
          <Field label="Usuário padrão (sugestão)" full>{(id) => (
            <select id={id} className="input" value={f.defaultUserId ?? ''} onChange={(e) => set('defaultUserId', Number(e.target.value) || null)}>
              <option value="">Nenhum (não sugerir)</option>
              {f.userIds.map((u) => <option key={u} value={u}>{store.person(u)?.name}</option>)}
            </select>)}
          </Field>
        )}

        <div className="form-section">Saldo e aparência</div>
        <Field label="Saldo inicial" error={errors.initialBalance}>{(id) => <MoneyInput id={id} value={f.initialBalance} onChange={(v) => set('initialBalance', v)} />}</Field>
        <Field label="Data de referência" error={errors.initialBalanceDate} hint="Lançamentos começam a partir desta data">{(id) => <input id={id} type="date" className="input" value={f.initialBalanceDate} onChange={(e) => set('initialBalanceDate', e.target.value)} />}</Field>
        <Field label="Cor">{() => (
          <div className="row wrap" style={{ gap: 6 }}>
            {PALETTE.map((c) => <button key={c} type="button" aria-label={`Cor ${c}`} onClick={() => set('color', c)} style={{ width: 28, height: 28, borderRadius: 9, background: c, border: f.color === c ? '3px solid var(--text)' : '2px solid transparent', cursor: 'pointer' }} />)}
          </div>
        )}</Field>
        <Field label="Ícone (emoji ou sigla)" hint="Opcional">{(id) => <input id={id} className="input" value={f.icon} maxLength={4} onChange={(e) => set('icon', e.target.value)} placeholder="🏦" />}</Field>
        {account && <label className="check" style={{ gridColumn: '1/-1' }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Conta ativa</label>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

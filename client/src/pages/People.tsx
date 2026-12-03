import { useEffect, useState } from 'react';
import { POST, PUT, DEL, ApiError } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { useToast } from '../lib/toast.tsx';
import { navigate } from '../lib/router.ts';
import type { Person } from '../lib/types.ts';
import { Button, Sheet, Field, ErrorBox, Empty, Avatar, Badge, Confirm, IconButton } from '../components/ui.tsx';
import { AccountChip } from '../components/bits.tsx';
import { PALETTE } from '../../../shared/constants.ts';

export function PeoplePage() {
  const store = useStore();
  const toast = useToast();
  const [editing, setEditing] = useState<Person | null | 'new'>(null);
  const [del, setDel] = useState<Person | null>(null);
  return (
    <>
      <div className="page-head">
        <div><h1>Pessoas</h1><p>Membros da família — titulares, usuários e responsáveis por gastos</p></div>
        <div className="page-actions"><Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Nova pessoa</Button></div>
      </div>
      {!store.people.length ? (
        <Empty icon="users" title="Nenhuma pessoa cadastrada" text="Cadastre quem faz parte das finanças da família. Uma pessoa pode ser titular de contas, usar contas de outros e ser responsável por gastos."
          action={<Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Cadastrar pessoa</Button>} />
      ) : (
        <div className="tiles">
          {store.people.map((p) => {
            const owned = store.accounts.filter((a) => a.ownerPersonId === p.id);
            const used = store.accounts.filter((a) => a.users.some((u) => u.personId === p.id));
            const cards = store.cards.filter((c) => c.ownerPersonId === p.id);
            return (
              <article key={p.id} className={`tile ${p.active ? '' : 'inactive'}`}>
                <div className="tile-head">
                  <Avatar person={p} size={44} />
                  <div style={{ flex: 1, minWidth: 0 }}><div className="tile-title">{p.name}</div><div className="tile-sub">{p.description || 'Sem descrição'}</div></div>
                  {!p.active && <Badge>Inativa</Badge>}
                  <IconButton icon="edit" label="Editar" onClick={() => setEditing(p)} />
                </div>
                <dl className="tile-meta">
                  <dt>Titular de</dt><dd>{owned.length ? owned.map((a) => <AccountChip key={a.id} account={a} />) : <span className="muted">—</span>}</dd>
                  <dt>Usa</dt><dd>{used.length ? used.map((a) => <AccountChip key={a.id} account={a} />) : <span className="muted">—</span>}</dd>
                  {cards.length > 0 && <><dt>Cartões</dt><dd>{cards.map((c) => <AccountChip key={c.id} card={c} />)}</dd></>}
                </dl>
                <div className="tile-actions">
                  <Button size="sm" variant="ghost" icon="list" onClick={() => navigate(`lancamentos?pessoa=${p.id}`)}>Gastos</Button>
                  <span style={{ flex: 1 }} />
                  <IconButton icon="trash" label="Excluir" onClick={() => setDel(p)} />
                </div>
              </article>
            );
          })}
        </div>
      )}
      <PersonForm open={editing !== null} person={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      <Confirm open={!!del} danger title={`Excluir ${del?.name}?`} confirmLabel="Excluir" text="Se a pessoa tiver contas ou lançamentos vinculados, desative-a para preservar o histórico."
        onClose={() => setDel(null)} onConfirm={async () => {
          try { await DEL(`/api/people/${del!.id}`); toast('success', 'Pessoa excluída'); await store.refresh(); } catch (e) { toast('error', (e as Error).message); }
          setDel(null);
        }} />
    </>
  );
}

function PersonForm({ open, person, onClose }: { open: boolean; person: Person | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [f, setF] = useState({ name: '', avatar: '', color: PALETTE[0], description: '', active: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setErrors({}); setError(null);
    setF(person ? { name: person.name, avatar: person.avatar ?? '', color: person.color, description: person.description ?? '', active: person.active }
      : { name: '', avatar: '', color: PALETTE[(store.people.length * 2 + 1) % PALETTE.length], description: '', active: true });
  }, [open, person, store.people.length]);
  async function submit() {
    if (!f.name.trim()) { setErrors({ name: 'Informe o nome' }); return; }
    setBusy(true); setError(null);
    try {
      const body = { ...f, avatar: f.avatar || null, description: f.description || null };
      if (person) await PUT(`/api/people/${person.id}`, body); else await POST('/api/people', body);
      toast('success', person ? 'Pessoa atualizada' : 'Pessoa cadastrada');
      await store.refresh();
      onClose();
    } catch (e) {
      if (e instanceof ApiError) { setErrors(e.fields); setError(e.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title={person ? 'Editar pessoa' : 'Nova pessoa'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit}>Salvar</Button></>}>
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {error && <ErrorBox message={error} />}
        <div className="row" style={{ justifyContent: 'center', padding: 8 }}><Avatar person={{ name: f.name || '?', color: f.color, avatar: f.avatar || null }} size={72} /></div>
        <Field label="Nome" error={errors.name}>{(id) => <input id={id} className="input" value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Avatar (emoji, opcional)" error={errors.avatar}>{(id) => <input id={id} className="input" value={f.avatar} maxLength={4} onChange={(e) => setF({ ...f, avatar: e.target.value })} placeholder="👩" />}</Field>
        <Field label="Cor">{() => (
          <div className="row wrap" style={{ gap: 6 }}>
            {PALETTE.map((c) => <button key={c} type="button" aria-label={`Cor ${c}`} onClick={() => setF({ ...f, color: c })} style={{ width: 30, height: 30, borderRadius: 99, background: c, border: f.color === c ? '3px solid var(--text)' : '2px solid transparent', cursor: 'pointer' }} />)}
          </div>
        )}</Field>
        <Field label="Descrição (opcional)" error={errors.description}>{(id) => <textarea id={id} className="input" rows={2} maxLength={240} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Ex.: mãe da Grasielli" />}</Field>
        {person && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Pessoa ativa</label>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

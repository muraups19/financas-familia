import { useState } from 'react';
import { GET, POST, PUT, DEL } from '../lib/api.ts';
import { sb } from '../lib/supabase.ts';
import { authError } from '../lib/auth.ts';
import { useLoad, useStore } from '../lib/store.tsx';
import { useToast } from '../lib/toast.tsx';
import type { Category, User } from '../lib/types.ts';
import { Button, Card, Sheet, Field, ErrorBox, Badge, IconButton, Confirm, Segmented, Spinner } from '../components/ui.tsx';
import { PALETTE } from '../../../shared/constants.ts';

export function SettingsPage({ user }: { user: User }) {
  const store = useStore();
  const toast = useToast();
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [editing, setEditing] = useState<Category | null | 'new'>(null);
  const [del, setDel] = useState<Category | null>(null);
  const members = useLoad(() => GET<{ members: { name: string; email: string; isMe: boolean }[] }>('/api/household').then((r) => r.members), []);
  const [invite, setInvite] = useState<string | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [pw, setPw] = useState({ newPassword: '', confirm: '' });
  const [pwErr, setPwErr] = useState<string | null>(null);
  const cats = store.categories.filter((c) => c.kind === kind);

  return (
    <>
      <div className="page-head"><div><h1>Ajustes</h1><p>{user.householdName} · {user.email}</p></div></div>
      <div className="grid grid-2">
        <Card title="Categorias" action={<div className="row"><Segmented size="sm" value={kind} onChange={setKind} options={[{ value: 'expense', label: 'Despesas' }, { value: 'income', label: 'Receitas' }]} /><Button size="sm" icon="plus" onClick={() => setEditing('new')}>Nova</Button></div>}>
          <ul className="list">
            {cats.map((c) => (
              <li key={c.id} className="list-row" style={{ opacity: c.active ? 1 : 0.5 }}>
                <span className="cat-emoji" style={{ background: c.color + '22', width: 32, height: 32 }}>{c.icon ?? '•'}</span>
                <div className="grow"><div className="title">{c.name}</div></div>
                {!c.active && <Badge>Inativa</Badge>}
                <IconButton icon="edit" label="Editar" onClick={() => setEditing(c)} />
                <IconButton icon="trash" label="Excluir" onClick={() => setDel(c)} />
              </li>
            ))}
          </ul>
        </Card>
        <div className="stack">
          <Card title="Acessos da família">
            {!members.data ? <Spinner /> : (
              <ul className="list">{members.data.map((m) => <li key={m.email} className="list-row"><div className="grow"><div className="title">{m.name}</div><div className="sub">{m.email}</div></div>{m.isMe && <Badge tone="info">você</Badge>}</li>)}</ul>
            )}
            <div className="stack" style={{ marginTop: 12, gap: 10 }}>
              <div className="form-section">Convidar membro</div>
              <p className="sub" style={{ margin: 0 }}>A pessoa cria a própria conta no app e, na tela "Espaço da família", escolhe "Tenho um convite" e digita o código. Vale por 7 dias e para um uso.</p>
              {mErr && <ErrorBox message={mErr} />}
              {invite && <div className="invite-code" aria-label="Código de convite">{invite}</div>}
              <div className="row">
                <Button variant="primary" icon="plus" loading={inviting} onClick={async () => {
                  setInviting(true); setMErr(null);
                  try { setInvite(await POST<string>('/api/household/invites')); } catch (err) { setMErr((err as Error).message); }
                  setInviting(false);
                }}>{invite ? 'Gerar outro código' : 'Gerar código de convite'}</Button>
                {invite && navigator.clipboard && <Button onClick={() => navigator.clipboard.writeText(invite).then(() => toast('success', 'Código copiado'))}>Copiar</Button>}
              </div>
            </div>
          </Card>
          <Card title="Alterar senha">
            <form className="form-grid" onSubmit={async (e) => {
              e.preventDefault();
              if (pw.newPassword.length < 8) { setPwErr('A nova senha precisa de pelo menos 8 caracteres'); return; }
              if (pw.newPassword !== pw.confirm) { setPwErr('As senhas não conferem'); return; }
              const { error } = await sb().auth.updateUser({ password: pw.newPassword });
              if (error) { setPwErr(authError(error).message); return; }
              setPw({ newPassword: '', confirm: '' }); setPwErr(null); toast('success', 'Senha alterada');
            }}>
              {pwErr && <div style={{ gridColumn: '1/-1' }}><ErrorBox message={pwErr} /></div>}
              <Field label="Nova senha" hint="Mínimo de 8 caracteres">{(id) => <input id={id} className="input" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />}</Field>
              <Field label="Confirmar nova senha">{(id) => <input id={id} className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />}</Field>
              <div style={{ gridColumn: '1/-1' }}><Button type="submit">Alterar senha</Button></div>
            </form>
          </Card>
        </div>
      </div>
      <CategoryForm open={editing !== null} category={editing === 'new' ? null : editing} kind={kind} onClose={() => setEditing(null)} />
      <Confirm open={!!del} danger title={`Excluir ${del?.name}?`} text="Categorias já usadas não podem ser excluídas — desative-as para preservar o histórico." confirmLabel="Excluir"
        onClose={() => setDel(null)} onConfirm={async () => {
          try { await DEL(`/api/categories/${del!.id}`); toast('success', 'Categoria excluída'); await store.refresh(); } catch (e) { toast('error', (e as Error).message); }
          setDel(null);
        }} />
    </>
  );
}

function CategoryForm({ open, category, kind, onClose }: { open: boolean; category: Category | null; kind: 'expense' | 'income'; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [f, setF] = useState({ name: '', icon: '', color: PALETTE[0], active: true });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<unknown>(null);
  const key = open ? category ?? 'new' : null;
  if (key !== last) { setLast(key); if (open) { setErr(null); setF(category ? { name: category.name, icon: category.icon ?? '', color: category.color, active: category.active } : { name: '', icon: '', color: PALETTE[3], active: true }); } }
  async function submit() {
    if (!f.name.trim()) { setErr('Informe o nome'); return; }
    setBusy(true);
    try {
      if (category) await PUT(`/api/categories/${category.id}`, f); else await POST('/api/categories', { ...f, kind });
      toast('success', 'Categoria salva'); await store.refresh(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title={category ? 'Editar categoria' : `Nova categoria de ${kind === 'expense' ? 'despesa' : 'receita'}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={submit}>Salvar</Button></>}>
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {err && <ErrorBox message={err} />}
        <Field label="Nome">{(id) => <input id={id} className="input" value={f.name} maxLength={50} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Ícone (emoji)">{(id) => <input id={id} className="input" value={f.icon} maxLength={4} onChange={(e) => setF({ ...f, icon: e.target.value })} />}</Field>
        <Field label="Cor">{() => <div className="row wrap" style={{ gap: 6 }}>{PALETTE.map((c) => <button key={c} type="button" aria-label={`Cor ${c}`} onClick={() => setF({ ...f, color: c })} style={{ width: 28, height: 28, borderRadius: 9, background: c, border: f.color === c ? '3px solid var(--text)' : '2px solid transparent', cursor: 'pointer' }} />)}</div>}</Field>
        {category && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Categoria ativa</label>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

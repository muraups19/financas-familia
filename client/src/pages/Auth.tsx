import { useState, type FormEvent } from 'react';
import { ApiError, rpc } from '../lib/api.ts';
import { sb, getConfig, builtInConfig, saveConfig, testConfig } from '../lib/supabase.ts';
import { authError } from '../lib/auth.ts';
import { Button, Field, ErrorBox, Segmented } from '../components/ui.tsx';
import { Icon } from '../components/Icon.tsx';

function Brand({ sub = 'Contas, cartões e acertos' }: { sub?: string }) {
  return (
    <div className="brand" style={{ padding: 0 }}>
      <span className="brand-mark"><Icon name="wallet" size={18} /></span>
      <span className="brand-text">Finanças da Família<small>{sub}</small></span>
    </div>
  );
}

const emailOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export function AuthPage({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!emailOk(form.email)) errs.email = 'E-mail inválido';
    if (mode === 'register' && form.password.length < 8) errs.password = 'Mínimo de 8 caracteres';
    if (mode === 'register' && !form.name.trim()) errs.name = 'Informe seu nome';
    if (!form.password) errs.password = 'Informe a senha';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null); setInfo(null);
    try {
      if (mode === 'login') {
        const { error: err } = await sb().auth.signInWithPassword({ email: form.email.trim(), password: form.password });
        if (err) throw authError(err);
        onDone();
      } else {
        const redirect = location.protocol.startsWith('http') ? location.origin + location.pathname : undefined;
        const { data, error: err } = await sb().auth.signUp({ email: form.email.trim(), password: form.password, options: { data: { name: form.name.trim() }, emailRedirectTo: redirect } });
        if (err) throw authError(err);
        if (data.session) onDone();
        else { setInfo('Conta criada! Abra o link de confirmação enviado para o seu e-mail e depois entre aqui.'); setMode('login'); }
      }
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); setError(err.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit} noValidate>
        <Brand />
        <h1>{mode === 'login' ? 'Bem-vindo de volta' : 'Criar sua conta'}</h1>
        <p>{mode === 'login' ? 'Entre para ver as finanças da família.' : 'Depois você cria o espaço da família ou entra com um código de convite.'}</p>
        {info && <div className="notice">{info}</div>}
        {error && <ErrorBox message={error} />}
        <div className="stack" style={{ gap: 14 }}>
          {mode === 'register' && <Field label="Seu nome" error={errors.name}>{(id) => <input id={id} className="input" value={form.name} onChange={set('name')} autoComplete="name" />}</Field>}
          <Field label="E-mail" error={errors.email}>{(id) => <input id={id} className="input" type="email" value={form.email} onChange={set('email')} autoComplete="email" inputMode="email" />}</Field>
          <Field label="Senha" error={errors.password}>{(id) => <input id={id} className="input" type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />}</Field>
          <Button variant="primary" type="submit" loading={busy}>{mode === 'login' ? 'Entrar' : 'Criar conta'}</Button>
          <Button type="button" variant="ghost" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); setErrors({}); setInfo(null); }}>
            {mode === 'login' ? 'Criar uma nova conta' : 'Já tenho conta'}
          </Button>
          {!builtInConfig() && <Button type="button" variant="ghost" size="sm" onClick={() => { saveConfig(null); location.reload(); }}>Trocar servidor Supabase</Button>}
        </div>
      </form>
    </div>
  );
}

/** First sign-in: create the family space or join one with an invite code. */
export function OnboardingPage({ suggestedName, email, onDone }: { suggestedName: string; email: string; onDone: () => void }) {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [form, setForm] = useState({ name: suggestedName, householdName: '', code: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = 'Informe seu nome';
    if (mode === 'join' && !/^[A-Za-z0-9]{8}$/.test(form.code.trim())) errs.code = 'O código tem 8 letras/números';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      if (mode === 'create') await rpc('create_household', { p: { name: form.name, householdName: form.householdName || null } });
      else await rpc('join_household', { p: { name: form.name, code: form.code.trim() } });
      onDone();
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); setError(err.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit} noValidate>
        <Brand sub={email} />
        <h1>Espaço da família</h1>
        <p>Crie um novo espaço ou entre no de alguém da família com o código de convite (Ajustes → Convidar).</p>
        <Segmented value={mode} onChange={(v) => { setMode(v); setErrors({}); setError(null); }} options={[{ value: 'create', label: 'Criar novo' }, { value: 'join', label: 'Tenho um convite' }]} />
        {error && <ErrorBox message={error} />}
        <div className="stack" style={{ gap: 14 }}>
          <Field label="Seu nome" error={errors.name}>{(id) => <input id={id} className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" />}</Field>
          {mode === 'create'
            ? <Field label="Nome da família (opcional)" error={errors.householdName}>{(id) => <input id={id} className="input" value={form.householdName} onChange={(e) => setForm({ ...form, householdName: e.target.value })} placeholder="Família Silva" />}</Field>
            : <Field label="Código de convite" error={errors.code}>{(id) => <input id={id} className="input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="AB12CD34" autoCapitalize="characters" maxLength={8} style={{ letterSpacing: '0.15em', fontWeight: 600 }} />}</Field>}
          <Button variant="primary" type="submit" loading={busy}>{mode === 'create' ? 'Criar espaço da família' : 'Entrar na família'}</Button>
          <Button type="button" variant="ghost" onClick={async () => { await sb().auth.signOut(); onDone(); }}>Sair</Button>
        </div>
      </form>
    </div>
  );
}

/** Shown when the build has no Supabase env: user pastes Project URL + anon key once. */
export function ConfigPage({ onDone }: { onDone: () => void }) {
  const cur = getConfig();
  const [form, setForm] = useState({ url: cur?.url ?? '', anonKey: cur?.anonKey ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const c = { url: form.url.trim().replace(/\/$/, ''), anonKey: form.anonKey.trim() };
    setBusy(true); setError(null);
    const err = await testConfig(c);
    setBusy(false);
    if (err) { setError(err); return; }
    saveConfig(c);
    onDone();
  }
  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit} noValidate>
        <Brand sub="Configuração inicial" />
        <h1>Conectar ao Supabase</h1>
        <p>No painel do Supabase: <b>Project Settings → API</b>. Copie a <i>Project URL</i> e a chave <i>anon public</i> (ou <i>publishable</i>). Isso fica salvo só neste aparelho.</p>
        {error && <ErrorBox message={error} />}
        <div className="stack" style={{ gap: 14 }}>
          <Field label="Project URL">{(id) => <input id={id} className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://xxxx.supabase.co" inputMode="url" autoCapitalize="off" />}</Field>
          <Field label="Chave anon public">{(id) => <textarea id={id} className="input" rows={3} value={form.anonKey} onChange={(e) => setForm({ ...form, anonKey: e.target.value })} autoCapitalize="off" spellCheck={false} />}</Field>
          <Button variant="primary" type="submit" loading={busy}>Conectar</Button>
        </div>
      </form>
    </div>
  );
}

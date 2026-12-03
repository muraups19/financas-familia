import { useState, type FormEvent } from 'react';
import { POST, ApiError } from '../lib/api.ts';
import type { User } from '../lib/types.ts';
import { Button, Field, ErrorBox } from '../components/ui.tsx';
import { Icon } from '../components/Icon.tsx';

export function AuthPage({ signupAllowed, onAuth }: { signupAllowed: boolean; onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>(signupAllowed ? 'register' : 'login');
  const [form, setForm] = useState({ name: '', householdName: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = 'E-mail inválido';
    if (mode === 'register' && form.password.length < 8) errs.password = 'Mínimo de 8 caracteres';
    if (mode === 'register' && !form.name.trim()) errs.name = 'Informe seu nome';
    if (!form.password) errs.password = 'Informe a senha';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      const r = await POST<{ user: User }>(mode === 'login' ? '/api/auth/login' : '/api/auth/register', form);
      onAuth(r.user);
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); setError(err.message); } else setError('Erro inesperado');
    } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit} noValidate>
        <div className="brand" style={{ padding: 0 }}>
          <span className="brand-mark"><Icon name="wallet" size={18} /></span>
          <span className="brand-text">Finanças da Família<small>Contas, cartões e acertos</small></span>
        </div>
        <h1>{mode === 'login' ? 'Bem-vindo de volta' : 'Crie o espaço da família'}</h1>
        <p>{mode === 'login' ? 'Entre para ver as finanças da família.' : 'O primeiro acesso cria a conta da família. Outros membros são convidados depois.'}</p>
        {error && <ErrorBox message={error} />}
        <div className="stack" style={{ gap: 14 }}>
          {mode === 'register' && (
            <>
              <Field label="Seu nome" error={errors.name}>{(id) => <input id={id} className="input" value={form.name} onChange={set('name')} autoComplete="name" />}</Field>
              <Field label="Nome da família (opcional)" error={errors.householdName}>{(id) => <input id={id} className="input" value={form.householdName} onChange={set('householdName')} placeholder="Família Silva" />}</Field>
            </>
          )}
          <Field label="E-mail" error={errors.email}>{(id) => <input id={id} className="input" type="email" value={form.email} onChange={set('email')} autoComplete="email" inputMode="email" />}</Field>
          <Field label="Senha" error={errors.password}>{(id) => <input id={id} className="input" type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />}</Field>
          <Button variant="primary" type="submit" loading={busy}>{mode === 'login' ? 'Entrar' : 'Criar conta'}</Button>
          {signupAllowed && (
            <Button type="button" variant="ghost" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); setErrors({}); }}>
              {mode === 'login' ? 'Criar uma nova conta' : 'Já tenho conta'}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

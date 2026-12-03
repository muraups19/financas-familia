import { useEffect, useState } from 'react';
import { setUnauthorizedHandler } from './lib/api.ts';
import type { User } from './lib/types.ts';
import { getConfig, sb } from './lib/supabase.ts';
import { resolveAuth, type AuthState } from './lib/auth.ts';
import { StoreProvider, useStore } from './lib/store.tsx';
import { ToastProvider } from './lib/toast.tsx';
import { EntryProvider, useEntry } from './lib/entry.tsx';
import { useRoute, navigate } from './lib/router.ts';
import { Icon } from './components/Icon.tsx';
import { Spinner, Sheet, ErrorBox, Button } from './components/ui.tsx';
import { AuthPage, OnboardingPage, ConfigPage } from './pages/Auth.tsx';
import { DashboardPage } from './pages/Dashboard.tsx';
import { MovementsPage } from './pages/Movements.tsx';
import { AccountsPage } from './pages/Accounts.tsx';
import { PeoplePage } from './pages/People.tsx';
import { CardsPage } from './pages/Cards.tsx';
import { SettlementsPage } from './pages/Settlements.tsx';
import { ReportsPage } from './pages/Reports.tsx';
import { SettingsPage } from './pages/Settings.tsx';

const NAV = [
  { page: 'painel', label: 'Painel', icon: 'home' },
  { page: 'lancamentos', label: 'Lançamentos', icon: 'list' },
  { page: 'contas', label: 'Contas', icon: 'bank' },
  { page: 'cartoes', label: 'Cartões', icon: 'card' },
  { page: 'pessoas', label: 'Pessoas', icon: 'users' },
  { page: 'acertos', label: 'Quem deve a quem?', icon: 'scale' },
  { page: 'relatorios', label: 'Relatórios', icon: 'chart' },
];

export function App() {
  const [configured, setConfigured] = useState(() => getConfig() !== null);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = () => resolveAuth().then((r) => { setAuth(r); setFailed(null); }).catch((e: Error) => setFailed(e.message));
  useEffect(() => {
    if (!configured) return;
    void load();
    setUnauthorizedHandler(() => setAuth({ kind: 'signed-out' }));
    const { data } = sb().auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') setAuth({ kind: 'signed-out' });
    });
    return () => data.subscription.unsubscribe();
  }, [configured]);
  if (!configured) return <ConfigPage onDone={() => setConfigured(true)} />;
  if (failed) return <div className="auth"><div className="card auth-card"><ErrorBox message={failed || 'Não foi possível conectar ao servidor.'} onRetry={load} /></div></div>;
  if (!auth) return <Spinner />;
  if (auth.kind === 'signed-out') return <AuthPage onDone={load} />;
  if (auth.kind === 'no-household') return <OnboardingPage email={auth.email} suggestedName={auth.suggestedName} onDone={load} />;
  return (
    <ToastProvider>
      <StoreProvider>
        <EntryProvider>
          <Shell user={auth.user} onLogout={async () => { await sb().auth.signOut().catch(() => {}); setAuth({ kind: 'signed-out' }); }} />
        </EntryProvider>
      </StoreProvider>
    </ToastProvider>
  );
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const route = useRoute();
  const { openNew } = useEntry();
  const { loading, error, refresh } = useStore();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'collapsed');
  const [more, setMore] = useState(false);
  useEffect(() => { localStorage.setItem('sidebar', collapsed ? 'collapsed' : 'open'); }, [collapsed]);
  useEffect(() => { window.scrollTo({ top: 0 }); setMore(false); }, [route.page]);
  // keyboard shortcut: N = new entry
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) && !document.querySelector('.sheet')) { e.preventDefault(); openNew(); }
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [openNew]);

  const page = (() => {
    switch (route.page) {
      case 'lancamentos': return <MovementsPage route={route} />;
      case 'contas': return <AccountsPage />;
      case 'cartoes': return <CardsPage route={route} />;
      case 'pessoas': return <PeoplePage />;
      case 'acertos': return <SettlementsPage />;
      case 'relatorios': return <ReportsPage />;
      case 'ajustes': return <SettingsPage user={user} />;
      default: return <DashboardPage />;
    }
  })();

  const active = (p: string) => route.page === p || (p === 'painel' && !NAV.some((n) => n.page === route.page) && route.page !== 'ajustes');

  return (
    <div className={`app ${collapsed ? 'collapsed' : ''}`}>
      <aside className="sidebar" aria-label="Navegação principal">
        <div className="brand">
          <span className="brand-mark"><Icon name="wallet" size={18} /></span>
          <span className="brand-text">Finanças<small>{user.householdName}</small></span>
        </div>
        <button className="btn btn-primary quick-add" onClick={() => openNew()} title="Novo lançamento (N)"><Icon name="plus" size={18} /><span>Novo lançamento</span></button>
        {NAV.map((n) => (
          <button key={n.page} className={`nav-item ${active(n.page) ? 'active' : ''}`} onClick={() => navigate(n.page)} title={n.label} aria-current={active(n.page) ? 'page' : undefined}>
            <Icon name={n.icon} /><span className="nav-label">{n.label}</span>
          </button>
        ))}
        <div className="sidebar-foot">
          <button className={`nav-item ${route.page === 'ajustes' ? 'active' : ''}`} onClick={() => navigate('ajustes')} title="Ajustes"><Icon name="settings" /><span className="nav-label">Ajustes</span></button>
          <button className="nav-item" onClick={() => setCollapsed(!collapsed)} title={collapsed ? 'Expandir menu' : 'Recolher menu'}><Icon name="sidebar" /><span className="nav-label">Recolher menu</span></button>
          <button className="nav-item" onClick={onLogout} title="Sair"><Icon name="logout" /><span className="nav-label">Sair ({user.name.split(' ')[0]})</span></button>
        </div>
      </aside>

      <header className="mobile-top">
        <div className="brand"><span className="brand-mark"><Icon name="wallet" size={16} /></span><span className="brand-text">Finanças<small>{user.householdName}</small></span></div>
        <button className="icon-btn" aria-label="Ajustes" onClick={() => navigate('ajustes')}><Icon name="settings" /></button>
      </header>

      <main className="main">
        {error && <ErrorBox message={error} onRetry={refresh} />}
        {loading ? <Spinner /> : page}
      </main>

      <nav className="tabbar" aria-label="Navegação">
        <button className={`tab ${active('painel') ? 'active' : ''}`} onClick={() => navigate('painel')}><Icon name="home" size={22} />Painel</button>
        <button className={`tab ${active('lancamentos') ? 'active' : ''}`} onClick={() => navigate('lancamentos')}><Icon name="list" size={22} />Lançamentos</button>
        <button className="tab-add" aria-label="Novo lançamento" onClick={() => openNew()}><Icon name="plus" size={26} strokeWidth={2.2} /></button>
        <button className={`tab ${active('cartoes') ? 'active' : ''}`} onClick={() => navigate('cartoes')}><Icon name="card" size={22} />Cartões</button>
        <button className={`tab ${['contas', 'pessoas', 'acertos', 'relatorios'].includes(route.page) ? 'active' : ''}`} onClick={() => setMore(true)}><Icon name="grid" size={22} />Mais</button>
      </nav>

      <Sheet open={more} title="Mais" onClose={() => setMore(false)}>
        <div className="stack" style={{ gap: 4 }}>
          {NAV.filter((n) => !['painel', 'lancamentos', 'cartoes'].includes(n.page)).map((n) => (
            <button key={n.page} className={`nav-item ${active(n.page) ? 'active' : ''}`} style={{ padding: 14 }} onClick={() => navigate(n.page)}><Icon name={n.icon} /><span>{n.label}</span></button>
          ))}
          <button className="nav-item" style={{ padding: 14 }} onClick={() => navigate('ajustes')}><Icon name="settings" /><span>Ajustes</span></button>
          <Button variant="ghost" icon="logout" onClick={onLogout}>Sair</Button>
        </div>
      </Sheet>
    </div>
  );
}

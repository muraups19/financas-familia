import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GET } from './api.ts';
import type { Account, Card, Category, Person } from './types.ts';

interface Store {
  people: Person[]; accounts: Account[]; categories: Category[]; cards: Card[];
  loading: boolean; error: string | null;
  /** bump after any mutation: reloads reference data and notifies data views */
  refresh: () => Promise<void>;
  version: number;
  person: (id: number | null | undefined) => Person | undefined;
  account: (id: number | null | undefined) => Account | undefined;
  category: (id: number | null | undefined) => Category | undefined;
  card: (id: number | null | undefined) => Card | undefined;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [p, a, c, k] = await Promise.all([GET<Person[]>('/api/people'), GET<Account[]>('/api/accounts'), GET<Category[]>('/api/categories'), GET<Card[]>('/api/cards')]);
      setPeople(p); setAccounts(a); setCategories(c); setCards(k); setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
      setVersion((v) => v + 1);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const value = useMemo<Store>(() => {
    const by = <T extends { id: number }>(list: T[]) => (id: number | null | undefined) => (id == null ? undefined : list.find((x) => x.id === id));
    return { people, accounts, categories, cards, loading, error, refresh, version, person: by(people), account: by(accounts), category: by(categories), card: by(cards) };
  }, [people, accounts, categories, cards, loading, error, refresh, version]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}

/** Loads async data and reloads whenever the store version (or deps) change. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const { version } = useStore();
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((e: Error) => alive && setState((s) => ({ data: s.data, error: e.message, loading: false })));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, tick, ...deps]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

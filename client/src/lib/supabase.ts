import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase connection. Build-time env (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY, set as
 * GitHub secrets for Pages and the .exe) wins; otherwise the user types them once on the
 * config screen and they are kept in localStorage. The anon key is public by design —
 * data is protected by Row Level Security + RPC functions in the database.
 */
export interface SupabaseConfig { url: string; anonKey: string }
const KEY = 'supabase-config';

export function builtInConfig(): SupabaseConfig | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return url && anonKey ? { url, anonKey } : null;
}

export function getConfig(): SupabaseConfig | null {
  const built = builtInConfig();
  if (built) return built;
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SupabaseConfig | null;
    return c?.url && c?.anonKey ? c : null;
  } catch { return null; }
}

export function saveConfig(c: SupabaseConfig | null): void {
  if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY);
  client = null;
}

let client: SupabaseClient | null = null;
export function sb(): SupabaseClient {
  if (client) return client;
  const c = getConfig();
  if (!c) throw new Error('Supabase não configurado');
  client = createClient(c.url, c.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return client;
}

/** Validates a URL/key pair by calling the public auth health endpoint. */
export async function testConfig(c: SupabaseConfig): Promise<string | null> {
  if (!/^https?:\/\/.+/.test(c.url)) return 'URL inválida (ex.: https://xxxx.supabase.co)';
  if (c.anonKey.length < 20) return 'Chave inválida';
  try {
    const r = await fetch(c.url.replace(/\/$/, '') + '/auth/v1/settings', { headers: { apikey: c.anonKey } });
    if (r.status === 401 || r.status === 403) return 'Chave anon recusada pelo Supabase';
    if (!r.ok) return `Supabase respondeu ${r.status}`;
    return null;
  } catch { return 'Não foi possível acessar essa URL'; }
}

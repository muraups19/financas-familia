import type { Session } from '@supabase/supabase-js';
import { sb } from './supabase.ts';
import { rpc, ApiError } from './api.ts';
import type { User } from './types.ts';

export type AuthState =
  | { kind: 'signed-out' }
  | { kind: 'no-household'; email: string; suggestedName: string }
  | { kind: 'ready'; user: User };

interface HouseholdInfo { household: { id: number; name: string }; member: { name: string; email: string }; members: { name: string; email: string; isMe: boolean }[] }

export async function resolveAuth(session?: Session | null): Promise<AuthState> {
  const s = session === undefined ? (await sb().auth.getSession()).data.session : session;
  if (!s) return { kind: 'signed-out' };
  const info = await rpc<HouseholdInfo | null>('household_info');
  if (!info) return { kind: 'no-household', email: s.user.email ?? '', suggestedName: (s.user.user_metadata?.name as string) ?? '' };
  return { kind: 'ready', user: { id: s.user.id, email: s.user.email ?? info.member.email, name: info.member.name, householdName: info.household.name } };
}

/** Supabase auth error → Portuguese message */
export function authError(e: { message?: string; code?: string; status?: number } | null): ApiError {
  const msg = e?.message ?? '';
  if (/invalid login credentials/i.test(msg)) return new ApiError(401, 'E-mail ou senha incorretos.');
  if (/email not confirmed/i.test(msg)) return new ApiError(401, 'Confirme seu e-mail pelo link enviado antes de entrar.');
  if (/already registered|already exists/i.test(msg)) return new ApiError(409, 'Este e-mail já tem conta. Entre com sua senha.', { email: 'E-mail já cadastrado' });
  if (/password/i.test(msg) && /(least|short|weak)/i.test(msg)) return new ApiError(422, 'Senha fraca: use pelo menos 8 caracteres.', { password: 'Senha fraca' });
  if (/rate limit|too many/i.test(msg)) return new ApiError(429, 'Muitas tentativas. Aguarde alguns minutos.');
  if (/fetch|network/i.test(msg)) return new ApiError(0, 'Sem conexão com o servidor. Verifique sua internet.');
  return new ApiError(e?.status ?? 400, msg || 'Erro inesperado');
}

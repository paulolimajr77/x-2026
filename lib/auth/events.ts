// SÓ SERVIDOR. Grava login, logout e login_failed no registro de atividades por
// public.log_auth_event, que o banco libera SÓ para service_role. O navegador nunca chama.
// O e-mail não é gravado em claro: o banco guarda só o sha256 dele.
import 'server-only'
import { headers } from 'next/headers'
import { isIP } from 'node:net'
import { trustedClientIp } from '@/lib/auth/client-ip'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export type AuthEventAction =
  | 'login'
  | 'logout'
  | 'login_failed'
  | 'password_reset_requested'
  | 'password_changed'
  | 'invite_accepted'
  | 'session_ended'

export type AuthEventInput = {
  email?: string
  userId?: string
  provider?: 'password' | 'google'
}

async function requestMeta(): Promise<{ ip?: string; user_agent?: string }> {
  const h = await headers()
  // IP do cabeçalho confiável (TRUSTED_CLIENT_IP_HEADER) ou, na falta dele, o informado pelo
  // cliente/proxy: o banco o guarda sempre como "não verificado".
  const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim()
  const ip =
    (await trustedClientIp()) ?? (forwarded && isIP(forwarded) !== 0 ? forwarded : undefined)
  const userAgent = h.get('user-agent')?.slice(0, 200) || undefined
  return { ...(ip ? { ip } : {}), ...(userAgent ? { user_agent: userAgent } : {}) }
}

/** Lança erro se o banco recusar: quem chama decide se a falha bloqueia o fluxo. */
export async function logAuthEvent(action: AuthEventAction, input: AuthEventInput): Promise<void> {
  const metadata = {
    ...(await requestMeta()),
    ...(input.provider ? { provider: input.provider } : {}),
  }
  const admin = createSupabaseAdminClient()
  const { error } = await admin.rpc('log_auth_event', {
    p_action: action,
    p_email: input.email ?? null,
    p_metadata: metadata,
    p_user_id: input.userId ?? undefined,
  })
  if (error) {
    throw new Error(`Registro de atividades: falha ao gravar ${action}: ${error.message}`)
  }
}

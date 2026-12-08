// SÓ SERVIDOR. Clientes do Supabase com a sessão do usuário (cookies da requisição).
// A sessão é a do usuário: tudo passa pela RLS com auth.uid(). Nunca usa service_role.
import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { createClient, type User } from '@supabase/supabase-js'
import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { createAuditFetch, type AuditOrigin } from '@/lib/audit/context'
import { sessionForwardHeaders } from '@/lib/auth/forward-headers'
import { sessionCookieOptions, withSessionCookieOptions } from './cookie-options'
import { supabasePublicEnv } from './env'
import type { AppSupabaseClient, Database } from './types'

type ServerClientOptions = {
  /** fetch alternativo (ex.: o que assina o contexto de auditoria). */
  fetch?: typeof fetch
  /** cabeçalhos extras para o Supabase (ex.: IP real do cliente para o limite de tentativas). */
  headers?: Record<string, string>
}

/**
 * Cliente com a sessão do usuário. Em Server Component o Next não deixa gravar cookie:
 * a renovação do token fica com o proxy (proxy.ts), que roda antes de toda página.
 */
export async function createSupabaseServerClient(
  options: ServerClientOptions = {},
): Promise<AppSupabaseClient> {
  const cookieStore = await cookies()
  const { url, anonKey } = supabasePublicEnv()
  // O aparelho de quem pediu vai junto: é o que "Sessões ativas" mostra.
  const forwarded = { ...sessionForwardHeaders(await headers()), ...options.headers }
  return createServerClient<Database>(url, anonKey, {
    // Cookie de sessão HttpOnly, Secure e de 7 dias (1.32-A).
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options: cookieOptions } of toSet) {
            cookieStore.set(name, value, withSessionCookieOptions(cookieOptions))
          }
        } catch {
          // Server Component: só leitura. O proxy renova a sessão.
        }
      },
    },
    global: { ...(options.fetch ? { fetch: options.fetch } : {}), headers: forwarded },
  })
}

/**
 * Cliente SEM cookies: a sessão que ele abrir fica só na memória desta requisição. Serve para
 * conferir a senha atual numa sessão nova sem mexer na do navegador antes da hora.
 */
export async function createSupabaseEphemeralClient(
  options: Pick<ServerClientOptions, 'headers'> = {},
): Promise<AppSupabaseClient> {
  const { url, anonKey } = supabasePublicEnv()
  return createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { ...sessionForwardHeaders(await headers()), ...options.headers } },
  })
}

/** Usuário da sessão, conferido no servidor de autenticação (getUser). Uma vez por requisição. */
export const getSessionUser = cache(async (): Promise<User | null> => {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return null
  return data.user
})

/**
 * Cliente com a sessão do usuário E o contexto de auditoria assinado (origem 'ui', sub =
 * usuário da sessão). Use este cliente para ESCREVER a partir do servidor do app: o
 * registro de atividades sai com origem 'ui' e o user agent da requisição. O banco só
 * aceita a assinatura se sub = auth.uid() (wrong_user), então ela não serve a outro usuário.
 *
 * O IP não vai no contexto assinado: atrás de proxy reverso o x-forwarded-for pode ser
 * forjado pelo cliente; o banco já guarda o IP do cabeçalho como "não verificado".
 */
export async function createAuditedServerClient(
  origin: AuditOrigin = 'ui',
): Promise<AppSupabaseClient | null> {
  const user = await getSessionUser()
  if (!user) return null
  const secret = process.env.AUDIT_CONTEXT_SECRET
  if (!secret) throw new Error('AUDIT_CONTEXT_SECRET não configurado')
  const userAgent = (await headers()).get('user-agent') ?? undefined
  const auditFetch = createAuditFetch({ origin, userId: user.id, userAgent }, secret)
  return createSupabaseServerClient({ fetch: auditFetch })
}

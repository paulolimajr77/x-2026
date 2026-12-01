'use server'
// Ações de servidor da autenticação: entrar (e-mail e senha / Google) e sair.
// Limite de tentativas: fica com o Supabase Auth ([auth.rate_limit] em supabase/config.toml
// e GOTRUE_RATE_LIMIT_* na VPS). Quando ele recusa por excesso (HTTP 429), a tela avisa.
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { logAuthEvent } from '@/lib/auth/events'
import { safeNextPath } from '@/lib/auth/redirect'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { ACTIVE_ORG_COOKIE } from '@/lib/tenancy/active-org'

export type LoginErrorKey = 'invalidCredentials' | 'rateLimited' | 'unavailable'
export type LoginState = { error: LoginErrorKey | null }

const MAX_EMAIL = 320
const MAX_PASSWORD = 1024

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value : ''
}

async function logQuietly(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'falha ao registrar evento de sessão')
  }
}

/**
 * Entrar com e-mail e senha. A mensagem de erro é a mesma para e-mail inexistente e senha
 * errada (não revela se o e-mail existe). Toda falha vira login_failed no registro.
 */
export async function loginWithPassword(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = field(formData, 'email').trim()
  const password = field(formData, 'password')
  const next = safeNextPath(field(formData, 'next'))

  // Entrada malformada nem chega ao Supabase e NÃO gera registro: quem manda lixo não
  // pode encher o registro de atividades.
  if (!email || !password || email.length > MAX_EMAIL || password.length > MAX_PASSWORD) {
    return { error: 'invalidCredentials' }
  }

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error || !data.user) {
    // Bloqueio por excesso de tentativas (429) também não gera registro.
    if (error?.status === 429) return { error: 'rateLimited' }
    await logQuietly(() => logAuthEvent('login_failed', { email, provider: 'password' }))
    return { error: 'invalidCredentials' }
  }

  // Lei 3: tudo é registrado. Se o registro do login falhar, a sessão não fica aberta.
  try {
    await logAuthEvent('login', { userId: data.user.id, provider: 'password' })
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'falha ao registrar login')
    await supabase.auth.signOut()
    return { error: 'unavailable' }
  }

  redirect(next)
}

/**
 * Origem canônica do site, vinda da configuração (SITE_URL, ou NEXT_PUBLIC_SITE_URL). Nunca
 * de cabeçalho da requisição (x-forwarded-host/host podem ser forjados e desviar o retorno
 * do login Google). Sem configuração, só em desenvolvimento cai em http://localhost:3000.
 */
function canonicalOrigin(): string {
  const configured = process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL
  if (!configured) {
    if (process.env.NODE_ENV === 'production') throw new Error('SITE_URL não configurado')
    return 'http://localhost:3000'
  }
  return new URL(configured).origin
}

/**
 * Entrar com Google. Só funciona com NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED=true e o provedor
 * configurado no Supabase. Cadastro aberto está desligado: conta Google sem usuário já
 * criado é recusada pelo Supabase Auth e volta para /login com erro.
 * O destino (redirectTo) também é conferido pelo Supabase contra additional_redirect_urls.
 */
export async function loginWithGoogle(formData: FormData): Promise<void> {
  if (process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED !== 'true') redirect('/login')
  const next = safeNextPath(field(formData, 'next'))
  const callback = new URL('/auth/callback', canonicalOrigin())
  if (next !== '/') callback.searchParams.set('next', next)

  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: callback.toString() },
  })
  if (error || !data.url) redirect('/login?error=oauth')
  redirect(data.url)
}

/** Sair: encerra a sessão, apaga a clínica ativa e registra logout. */
export async function logout(): Promise<void> {
  const user = await getSessionUser()
  const supabase = await createSupabaseServerClient()
  await supabase.auth.signOut()
  ;(await cookies()).delete(ACTIVE_ORG_COOKIE)
  if (user) {
    await logQuietly(() => logAuthEvent('logout', { userId: user.id }))
  }
  redirect('/login')
}

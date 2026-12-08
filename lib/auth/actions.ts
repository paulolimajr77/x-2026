'use server'
// Ações de servidor da autenticação: entrar (e-mail e senha / Google) e sair.
// Limite de tentativas: fica com o Supabase Auth ([auth.rate_limit] em supabase/config.toml
// e GOTRUE_RATE_LIMIT_* na VPS). Quando ele recusa por excesso (HTTP 429), a tela avisa.
import { createHash } from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { logAuthEvent } from '@/lib/auth/events'
import { canonicalOrigin } from '@/lib/auth/origin'
import { safeNextPath } from '@/lib/auth/redirect'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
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
 * A falha vira linha no registro? Pergunta ao contador do banco (1.32-E): 1ª do e-mail em 15 min e
 * teto global de 200 por hora. Vai só o sha256 do e-mail. Contador fora do ar: registra (lei 3).
 */
async function failureWorthLogging(email: string): Promise<boolean> {
  try {
    const hash = createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
    const { data, error } = await createSupabaseAdminClient().rpc('auth_failure_note', {
      p_email_sha256: hash,
    })
    if (error) throw new Error(error.message)
    return data !== false
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'falha no contador de login')
    return true
  }
}

/**
 * Entrar com e-mail e senha. A mensagem de erro é a mesma para e-mail inexistente e senha
 * errada (não revela se o e-mail existe). A falha vira login_failed no registro só quando o
 * contador deixa (failureWorthLogging); a resposta é a mesma com ou sem linha.
 */
export async function loginWithPassword(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const parsed = z
    .object({
      email: z.string().trim().min(1).max(MAX_EMAIL),
      password: z.string().min(1).max(MAX_PASSWORD),
    })
    .safeParse({ email: field(formData, 'email'), password: field(formData, 'password') })
  const next = safeNextPath(field(formData, 'next'))

  // Entrada malformada nem chega ao Supabase e NÃO gera registro: quem manda lixo não
  // pode encher o registro de atividades.
  if (!parsed.success) return { error: 'invalidCredentials' }
  const { email, password } = parsed.data

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error || !data.user) {
    // Bloqueio por excesso de tentativas (429) também não gera registro.
    if (error?.status === 429) return { error: 'rateLimited' }
    if (await failureWorthLogging(email)) {
      await logQuietly(() => logAuthEvent('login_failed', { email, provider: 'password' }))
    }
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
 * Entrar com Google. Só funciona com NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED=true e o provedor
 * configurado no Supabase. Cadastro aberto está desligado: conta Google sem usuário já
 * criado é recusada pelo Supabase Auth e volta para /login com erro.
 * O destino (redirectTo) também é conferido pelo Supabase contra additional_redirect_urls.
 */
export async function loginWithGoogle(formData: FormData): Promise<void> {
  if (process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED !== 'true') redirect('/login')
  const next = safeNextPath(z.string().catch('').parse(formData.get('next')))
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

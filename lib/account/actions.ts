'use server'
// Ações de servidor de "Meu perfil".
//
// Toda ação recebe o usuário em que a tela foi desenhada, SÓ para comparar com o da sessão:
// numa aba antiga, depois de outra pessoa entrar no mesmo navegador, a ação é recusada. A
// pessoa gravada é sempre a da sessão.
//
// saveMyData e as sessões são da PESSOA, não de uma clínica: o banco só deixa mexer no que é do
// próprio auth.uid(). saveMyMembershipPrefs grava no vínculo da pessoa com a clínica: a clínica
// vem de getOrgForWrite() (a ativa; o id da tela só é comparado). Não há chave de permissão:
// vale para todo membro ativo, e o banco confere.
import { createHash } from 'node:crypto'
import { isAuthSessionMissingError, type User } from '@supabase/supabase-js'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { logAuthEvent } from '@/lib/auth/events'
import { failureWorthLogging } from '@/lib/auth/failure-log'
import { requestPasswordReset } from '@/lib/auth/recover'
import { logError } from '@/lib/observability/log-error'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import {
  createAuditedServerClient,
  createSupabaseEphemeralClient,
  createSupabaseServerClient,
  getSessionUser,
} from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  INITIAL_ACCOUNT_STATE,
  MY_DATA_FIELDS,
  mapAccountDbError,
  mapPasswordError,
  myDataSchema,
  passwordSchema,
  prefsSchema,
  type AccountFormState,
} from './schema'

const PATH = '/configuracoes/meu-perfil'

const fail = (error: string, fieldErrors: Record<string, string> = {}): AccountFormState => ({
  status: 'error',
  error,
  fieldErrors,
})
const saved: AccountFormState = { ...INITIAL_ACCOUNT_STATE, status: 'saved' }

function dbFailure(error: { message: string }, route: string): AccountFormState {
  const key = mapAccountDbError(error)
  if (key === 'generic') logError(new Error(`Meu perfil: ${error.message}`), { route })
  return fail(key)
}

/** A pessoa da sessão, se for a mesma em que a tela foi desenhada. */
async function sameUser(renderedUserId: string): Promise<User | null> {
  const user = await getSessionUser()
  return user && user.id === renderedUserId ? user : null
}

function fieldErrorsOf(issues: { path: PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {}
  for (const issue of issues) {
    const name = String(issue.path[0] ?? '')
    if (name && !(name in out)) out[name] = issue.message
  }
  return out
}

/** `country` vem da tela e só serve de prefixo para telefone digitado sem ele. */
export async function saveMyData(
  renderedUserId: string,
  country: 'BR' | 'PT',
  _: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const user = await sameUser(renderedUserId)
  if (!user) return fail('accountChanged')
  const parsed = myDataSchema(country === 'BR' ? 'BR' : 'PT').safeParse(
    Object.fromEntries(
      MY_DATA_FIELDS.map((name) => {
        const value = form.get(name)
        return [name, typeof value === 'string' ? value : '']
      }),
    ),
  )
  if (!parsed.success) return fail('invalidValue', fieldErrorsOf(parsed.error.issues))

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client
    .from('user_profiles')
    .upsert({ user_id: user.id, ...parsed.data }, { onConflict: 'user_id' })
  if (error) return dbFailure(error, 'saveMyData')
  // O nome aparece no rodapé do menu, em toda a área logada.
  revalidatePath('/', 'layout')
  return saved
}

export async function saveMyMembershipPrefs(
  renderedOrgId: string,
  renderedUserId: string,
  _: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!(await sameUser(renderedUserId))) return fail('accountChanged')
  const parsed = prefsSchema.safeParse({
    agendaColor: form.get('agendaColor') ?? undefined,
    agendaDefaultView: form.get('agendaDefaultView') ?? undefined,
  })
  if (!parsed.success) return fail('invalidValue')

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('set_my_membership_prefs', {
    p_org: org.id,
    p_agenda_color: parsed.data.agendaColor ?? null,
    p_agenda_default_view: parsed.data.agendaDefaultView ?? null,
  })
  if (error) return dbFailure(error, 'saveMyMembershipPrefs')
  revalidatePath(PATH)
  return saved
}

/** Encerra uma outra sessão da própria pessoa (o banco confere a sessão atual e registra). */
export async function endSession(
  renderedUserId: string,
  sessionId: string,
): Promise<AccountFormState> {
  if (!(await sameUser(renderedUserId))) return fail('accountChanged')
  if (!z.uuid().safeParse(sessionId).success) return fail('invalidValue')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('end_my_session', { p_session_id: sessionId })
  if (error) return dbFailure(error, 'endSession')
  revalidatePath(PATH)
  return saved
}

const verifiedTotp = (user: User) =>
  user.factors?.find((f) => f.factor_type === 'totp' && f.status === 'verified')

/**
 * "Encerrar todas": todas menos a deste aparelho. O Auth responde sem erro a uma sessão que já
 * não vale, e não olha o segundo fator: as duas conferências são feitas aqui antes.
 */
export async function endOtherSessions(renderedUserId: string): Promise<AccountFormState> {
  const user = await sameUser(renderedUserId)
  if (!user) return fail('accountChanged')
  const supabase = await createSupabaseServerClient()
  // my_sessions recusa quando a sessão do pedido já não está ativa.
  const live = await supabase.rpc('my_sessions')
  if (live.error) return dbFailure(live.error, 'endOtherSessions')
  if (verifiedTotp(user)) {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if (data?.currentLevel !== 'aal2') return fail('mfaRequired')
  }
  const { error } = await supabase.auth.signOut({ scope: 'others' })
  if (error) return dbFailure(error, 'endOtherSessions')
  try {
    await logAuthEvent('session_ended', { userId: user.id })
  } catch (err) {
    // As sessões já foram encerradas: a falha do registro vai para o log de erros.
    logError(err, { route: 'endOtherSessions' })
  }
  revalidatePath(PATH)
  return saved
}

/** O registro não pode derrubar a resposta de algo que já aconteceu: falha vai para o log. */
async function logQuietly(route: string, job: () => Promise<void>) {
  try {
    await job()
  } catch (err) {
    logError(err, { route })
  }
}

/** Limite de tentativas por pessoa (o mesmo mecanismo dos pedidos de e-mail). Falha fechada. */
async function passwordAttemptAllowed(userId: string): Promise<boolean> {
  const { data, error } = await createSupabaseAdminClient().rpc('allow_email_request', {
    p_email_sha256: createHash('sha256').update(userId).digest('hex'),
    p_kind: 'password_check',
  })
  if (error) logError(new Error(`Troca de senha: limite: ${error.message}`), { route: 'password' })
  return data === true
}

/**
 * O navegador passa a usar a sessão nova; só DEPOIS a antiga é encerrada (o Auth costuma já tê-la
 * apagado). Falso = os cookies ficaram como estavam.
 */
async function adoptSession(fresh: AppSupabaseClient): Promise<boolean> {
  try {
    const next = (await fresh.auth.getSession()).data.session
    if (!next) return false
    const browser = await createSupabaseServerClient()
    const old = (await browser.auth.getSession()).data.session?.access_token
    const { error } = await browser.auth.setSession({
      access_token: next.access_token,
      refresh_token: next.refresh_token,
    })
    if (error) {
      logError(error, { route: 'changePassword' })
      return false
    }
    if (old) {
      const ended = await createSupabaseAdminClient().auth.admin.signOut(old, 'local')
      // A sessão antiga já não existir é o esperado: não é erro.
      if (ended.error && !isAuthSessionMissingError(ended.error)) {
        logError(ended.error, { route: 'changePassword' })
      }
    }
    return true
  } catch (err) {
    logError(err, { route: 'changePassword' })
    return false
  }
}

/**
 * Trocar a senha. O Auth exige entrada recente para isso (não se desliga): a senha atual abre
 * uma sessão NOVA, fora dos cookies, e é nela que a senha é trocada. Dando certo, o navegador
 * passa a usar a sessão nova e a antiga é encerrada.
 *
 * Recusa antes do código do segundo fator: a sessão nova é encerrada e o navegador não muda.
 * Recusa DEPOIS do código aceito: o Auth, ao aceitá-lo, apaga as sessões só com senha (a do
 * navegador pode ser uma delas); por isso o navegador passa para a sessão nova, em dois
 * fatores, e o erro é mostrado.
 *
 * Senha atual errada entra no registro como falha de entrada quando o contador do login deixa
 * (failureWorthLogging, 1.36-j); conferir a certa não é um novo
 * login: do sucesso só vai password_changed.
 */
export async function changePassword(
  renderedUserId: string,
  _: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const user = await sameUser(renderedUserId)
  if (!user?.email) return fail('accountChanged')
  const email = user.email
  const parsed = passwordSchema.safeParse(
    Object.fromEntries(
      ['currentPassword', 'newPassword', 'confirmPassword', 'code'].map((name) => {
        const value = form.get(name)
        return [name, typeof value === 'string' ? value : '']
      }),
    ),
  )
  if (!parsed.success) return fail('invalidValue', fieldErrorsOf(parsed.error.issues))
  const { currentPassword, newPassword, code } = parsed.data
  const factor = verifiedTotp(user)
  if (factor && !code) return fail('codeRequired', { code: 'codeRequired' })
  if (!(await passwordAttemptAllowed(user.id))) return fail('rateLimited')

  const fresh = await createSupabaseEphemeralClient({ headers: await authForwardHeaders() })
  const signIn = await fresh.auth.signInWithPassword({ email, password: currentPassword })
  if (signIn.error) {
    const key = mapPasswordError('signIn', signIn.error)
    if (key === 'wrongPassword' && (await failureWorthLogging(email))) {
      await logQuietly('changePassword', () =>
        logAuthEvent('login_failed', { email, provider: 'password' }),
      )
    }
    return fail(key)
  }

  const refused = (step: 'mfa' | 'update', error: { message: string; code?: string }) => {
    const key = mapPasswordError(step, error)
    if (key === 'generic') {
      logError(new Error(`Troca de senha (${step}): ${error.code ?? error.message}`), {
        route: 'changePassword',
      })
    }
    return fail(key)
  }
  // Enquanto o navegador não adotar a sessão nova, ela é encerrada na saída, haja o que houver.
  let adopted = false
  try {
    if (factor) {
      const verified = await fresh.auth.mfa.challengeAndVerify({ factorId: factor.id, code })
      if (verified.error) return refused('mfa', verified.error)
    }
    let failure: { message: string; code?: string } | null
    try {
      failure = (await fresh.auth.updateUser({ password: newPassword })).error
    } catch (err) {
      failure = { message: err instanceof Error ? err.message : 'falha' }
    }
    if (failure) {
      if (factor) {
        adopted = await adoptSession(fresh)
        if (adopted) revalidatePath(PATH)
      }
      return refused('update', failure)
    }
    adopted = await adoptSession(fresh)
    await logQuietly('changePassword', () => logAuthEvent('password_changed', { userId: user.id }))
    if (!adopted) return fail('changedSignInAgain')
    revalidatePath(PATH)
    return saved
  } finally {
    if (!adopted) await fresh.auth.signOut({ scope: 'local' })
  }
}

/** Quem não tem senha (só Google) recebe o link pelo mesmo fluxo de "esqueci minha senha". */
export async function sendPasswordLink(renderedUserId: string): Promise<AccountFormState> {
  const user = await sameUser(renderedUserId)
  if (!user?.email) return fail('accountChanged')
  const form = new FormData()
  form.set('email', user.email)
  const result = await requestPasswordReset({ status: 'idle' }, form)
  return result.status === 'sent' ? saved : fail('generic')
}

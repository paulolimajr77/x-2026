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
import type { User } from '@supabase/supabase-js'
import { revalidatePath } from 'next/cache'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { logAuthEvent } from '@/lib/auth/events'
import { requestPasswordReset } from '@/lib/auth/recover'
import { logError } from '@/lib/observability/log-error'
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
  const raw = Object.fromEntries(
    MY_DATA_FIELDS.map((name) => {
      const value = form.get(name)
      return [name, typeof value === 'string' ? value : '']
    }),
  )
  const parsed = myDataSchema(country === 'BR' ? 'BR' : 'PT').safeParse(raw)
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
  if (!UUID.test(sessionId)) return fail('invalidValue')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('end_my_session', { p_session_id: sessionId })
  if (error) return dbFailure(error, 'endSession')
  revalidatePath(PATH)
  return saved
}

/** "Encerrar todas": todas menos a deste aparelho. */
export async function endOtherSessions(renderedUserId: string): Promise<AccountFormState> {
  const user = await sameUser(renderedUserId)
  if (!user) return fail('accountChanged')
  const supabase = await createSupabaseServerClient()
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

/**
 * Trocar a senha. O Auth exige entrada recente para isso (não se desliga): a senha atual abre
 * uma sessão NOVA, fora dos cookies, e é nela que a senha é trocada. Dando certo, o navegador
 * passa a usar a sessão nova e a antiga é encerrada; dando errado, a nova é encerrada e nada
 * muda. Quem tem segundo fator informa o código, para a sessão nova continuar em dois fatores.
 * Só password_changed vai para o registro: conferir a senha aqui não é um novo login.
 */
export async function changePassword(
  renderedUserId: string,
  _: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const user = await sameUser(renderedUserId)
  if (!user?.email) return fail('accountChanged')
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
  const factor = user.factors?.find((f) => f.factor_type === 'totp' && f.status === 'verified')
  if (factor && !code) return fail('codeRequired', { code: 'codeRequired' })

  const fresh = await createSupabaseEphemeralClient({ headers: await authForwardHeaders() })
  const signIn = await fresh.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  })
  if (signIn.error) return fail(mapPasswordError('signIn', signIn.error))

  const refuse = async (step: 'mfa' | 'update', error: { message: string; code?: string }) => {
    await fresh.auth.signOut({ scope: 'local' })
    const key = mapPasswordError(step, error)
    if (key === 'generic') {
      logError(new Error(`Troca de senha (${step}): ${error.code ?? error.message}`), {
        route: 'changePassword',
      })
    }
    return fail(key)
  }
  if (factor) {
    const verified = await fresh.auth.mfa.challengeAndVerify({ factorId: factor.id, code })
    if (verified.error) return refuse('mfa', verified.error)
  }
  const updated = await fresh.auth.updateUser({ password: newPassword })
  if (updated.error) return refuse('update', updated.error)

  // A sessão antiga sai (e com ela os cookies); entram os da nova.
  const { data } = await fresh.auth.getSession()
  const browser = await createSupabaseServerClient()
  const ended = await browser.auth.signOut({ scope: 'local' })
  if (ended.error) logError(ended.error, { route: 'changePassword' })
  if (data.session) {
    const adopted = await browser.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    })
    if (adopted.error) logError(adopted.error, { route: 'changePassword' })
  }
  try {
    await logAuthEvent('password_changed', { userId: user.id })
  } catch (err) {
    // A senha já mudou: a falha do registro vai para o log de erros.
    logError(err, { route: 'changePassword' })
  }
  revalidatePath(PATH)
  return saved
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

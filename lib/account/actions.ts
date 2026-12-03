'use server'
// Ações de servidor de "Meu perfil".
//
// saveMyData e as sessões são da PESSOA, não de uma clínica: o banco só deixa mexer no que é do
// próprio auth.uid(). saveMyMembershipPrefs grava no vínculo da pessoa com a clínica: a clínica
// vem de getOrgForWrite() (a ativa; o id da tela só é comparado). Não há chave de permissão:
// vale para todo membro ativo, e o banco confere.
import { revalidatePath } from 'next/cache'
import { logAuthEvent } from '@/lib/auth/events'
import { logError } from '@/lib/observability/log-error'
import {
  createAuditedServerClient,
  createSupabaseServerClient,
  getSessionUser,
} from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  INITIAL_ACCOUNT_STATE,
  MY_DATA_FIELDS,
  mapAccountDbError,
  myDataSchema,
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

/** `country` vem da tela e só serve de prefixo para telefone digitado sem ele. */
export async function saveMyData(
  country: 'BR' | 'PT',
  _: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const user = await getSessionUser()
  if (!user) return fail('forbidden')
  const raw = Object.fromEntries(
    MY_DATA_FIELDS.map((name) => {
      const value = form.get(name)
      return [name, typeof value === 'string' ? value : '']
    }),
  )
  const parsed = myDataSchema(country === 'BR' ? 'BR' : 'PT').safeParse(raw)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? '')
      if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message
    }
    return fail('invalidValue', fieldErrors)
  }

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
  _: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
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

/** Encerra uma outra sessão da própria pessoa (o banco registra). */
export async function endSession(sessionId: string): Promise<AccountFormState> {
  if (!UUID.test(sessionId)) return fail('invalidValue')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('end_my_session', { p_session_id: sessionId })
  if (error) return dbFailure(error, 'endSession')
  revalidatePath(PATH)
  return saved
}

/** "Encerrar todas": todas menos a deste aparelho. */
export async function endOtherSessions(): Promise<AccountFormState> {
  const user = await getSessionUser()
  if (!user) return fail('forbidden')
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

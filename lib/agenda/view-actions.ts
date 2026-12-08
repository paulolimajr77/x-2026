'use server'
// "Usar esta visão como padrão" grava no vínculo da própria pessoa com a clínica
// (public.set_my_membership_prefs, a mesma função de Meu perfil). A clínica vem de
// getOrgForWrite() (a ativa; o id da tela só é comparado) e a pessoa é a da sessão. Não há chave
// de permissão: vale para todo membro ativo, e o banco confere.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient, getSessionUser } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { isAgendaView } from './view'

export type AgendaActionError =
  'accountChanged' | 'clinicChanged' | 'forbidden' | 'invalidValue' | 'generic'

export type AgendaActionResult = { error: AgendaActionError | null }

export async function setDefaultAgendaView(
  renderedOrgId: string,
  renderedUserId: string,
  view: string,
): Promise<AgendaActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { error: refusal }
  const parsedView = z.string().refine(isAgendaView).safeParse(view)
  const user = await getSessionUser()
  if (!user || user.id !== renderedUserId) return { error: 'accountChanged' }
  if (!parsedView.success) return { error: 'invalidValue' }

  const client = await createAuditedServerClient()
  if (!client) return { error: 'forbidden' }
  const { error } = await client.rpc('set_my_membership_prefs', {
    p_org: org.id,
    p_agenda_color: null,
    p_agenda_default_view: parsedView.data,
  })
  if (error) {
    logError(new Error(`Agenda: visão padrão: ${error.message}`), { route: 'setDefaultAgendaView' })
    return { error: 'generic' }
  }
  revalidatePath('/agenda')
  revalidatePath('/configuracoes/meu-perfil')
  return { error: null }
}

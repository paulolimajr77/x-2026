'use server'
// Definições › Notificações › Da clínica: o que o aviso mostra fora do app e a cor do canal. A clínica
// vem de getOrgForWrite() (a ativa; o id da tela só é comparado); a permissão é conferida aqui e de
// novo pelo banco (public.save_notice_settings). Erro vira chave de messages/*.json › noticeSettings.errors.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { LOCK_SCREEN_MODES } from './lock-screen'

export type NoticeSettingsResult = { ok: true } | { ok: false; error: string }

const input = z.object({ lockScreen: z.enum(LOCK_SCREEN_MODES), channelColor: z.boolean() })

export async function saveNoticeSettings(
  renderedOrgId: string,
  lockScreen: string,
  channelColor: boolean,
): Promise<NoticeSettingsResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false, error: refusal }
  if (!(await checkPermission('clinic_settings.hours_edit')).allowed)
    return { ok: false, error: 'forbidden' }
  const parsed = input.safeParse({ lockScreen, channelColor })
  if (!parsed.success) return { ok: false, error: 'generic' }
  const db = await createAuditedServerClient()
  if (!db) return { ok: false, error: 'forbidden' }

  const { error } = await db.rpc('save_notice_settings', {
    p_org: org.id,
    p_lock_screen: parsed.data.lockScreen,
    p_channel_color: parsed.data.channelColor,
  })
  if (error) {
    if (error.code === '42501') return { ok: false, error: 'forbidden' }
    logError(error, { route: 'notice-settings', orgId: org.id })
    return { ok: false, error: 'generic' }
  }
  revalidatePath('/configuracoes/notificacoes')
  return { ok: true }
}

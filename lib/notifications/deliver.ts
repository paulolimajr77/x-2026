'use client'
// Entrega: o aviso na tela (sonner), o som e o aviso do navegador. O que aparece FORA do app
// segue a opção da clínica (lock-screen.ts); na tela sempre vai o nome e o texto.
import { toast } from 'sonner'
import { noticeAccessories } from './brand'
import { emitBrowserNotice } from './emit'
import { NOTIFY_KINDS, type NotifyKind } from './kinds'
import { redactForLockScreen, type LockScreenMode, type OutsideNotice } from './lock-screen'
import type { KindPrefs } from './prefs'
import { playCustomSound, playSound } from './sounds'

export const NOTICE_DURATION_MS = 4_000

export type DeliverInput = {
  kind: NotifyKind
  /** Uma conversa = um aviso: o mais novo substitui o anterior. */
  conversationId: string
  title: string
  body: string
  actionLabel: string
  neutral: OutsideNotice
  lockScreen: LockScreenMode
  channelName: string | null
  colored: boolean
  /** O que esta pessoa deixou ligado neste aparelho para este tipo de aviso. */
  prefs: KindPrefs
  /** O som da clínica para o pedido de pessoa (a rota entrega o arquivo); nulo = o do produto. */
  soundUrl?: string | null
}

export function deliverNotice(input: DeliverInput): void {
  const href = `/conversas/${input.conversationId}`
  if (input.prefs.screen) {
    toast(input.title, {
      id: `${input.kind}:${input.conversationId}`,
      description: input.body || undefined,
      duration: NOTICE_DURATION_MS,
      action: {
        label: input.actionLabel,
        onClick: () => window.location.assign(new URL(href, window.location.origin).href),
      },
      ...noticeAccessories(input.colored, input.channelName),
    })
  }
  if (input.prefs.sound) {
    const { sound } = NOTIFY_KINDS[input.kind]
    if (input.kind === 'handoff' && input.soundUrl) playCustomSound(input.soundUrl, sound)
    else playSound(sound)
  }
  if (!input.prefs.browser) return
  // Pedido de pessoa e atribuição levam o nome do paciente no corpo: o título já diz o que houve.
  const outside = redactForLockScreen(
    input,
    input.lockScreen,
    input.neutral,
    input.kind !== 'message_inbound',
  )
  emitBrowserNotice({ kind: input.kind, tag: input.conversationId, href, ...outside })
}

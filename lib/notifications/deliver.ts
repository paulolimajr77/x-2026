'use client'
// Entrega: o aviso na tela (sonner), o som e o aviso do navegador. O que aparece FORA do app
// segue a opção da clínica (lock-screen.ts); na tela sempre vai o nome e o texto.
import { toast } from 'sonner'
import { noticeAccessories } from './brand'
import { emitBrowserNotice } from './emit'
import { NOTIFY_KINDS, type NotifyKind } from './kinds'
import { redactForLockScreen, type LockScreenMode, type OutsideNotice } from './lock-screen'
import { playSound } from './sounds'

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
}

export function deliverNotice(input: DeliverInput): void {
  const href = `/conversas/${input.conversationId}`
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
  playSound(NOTIFY_KINDS[input.kind].sound)
  const outside = redactForLockScreen(input, input.lockScreen, input.neutral)
  emitBrowserNotice({ kind: input.kind, tag: input.conversationId, href, ...outside })
}

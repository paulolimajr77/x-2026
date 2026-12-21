// Como uma resposta sai: bolhas, tempo "a escrever", janela de horário e texto repetido. Puro.
import { TZDate } from '@date-fns/tz'
import type { Protection } from '@/lib/channels/pacing'

export type Bubble = { text: string; typingMs: number }

const LIST_ITEM = /^([-•*]|\d+[.)])\s/

export function planSend(
  text: string,
  {
    maxBubbles = 3,
    delayPerCharMs = 22,
    delayMinMs = 1200,
    delayMaxMs = 7500,
    random = Math.random,
  }: {
    maxBubbles?: number
    delayPerCharMs?: number
    delayMinMs?: number
    delayMaxMs?: number
    random?: () => number
  } = {},
): Bubble[] {
  const paragraphs: string[] = []
  for (const part of text.split(/\n\s*\n/)) {
    const paragraph = part.trim()
    if (!paragraph) continue
    const last = paragraphs.length - 1
    // Itens seguidos de uma lista não se separam.
    if (LIST_ITEM.test(paragraph) && last >= 0 && LIST_ITEM.test(paragraphs[last]!)) {
      paragraphs[last] += `\n${paragraph}`
    } else paragraphs.push(paragraph)
  }
  if (paragraphs.length > maxBubbles) {
    paragraphs.push(paragraphs.splice(maxBubbles - 1).join('\n\n'))
  }
  return paragraphs.map((bubble) => ({
    text: bubble,
    typingMs: Math.min(
      delayMaxMs,
      Math.max(delayMinMs, Math.round(bubble.length * delayPerCharMs + random() * 800)),
    ),
  }))
}

/** A clínica está a começar a conversa (e não a responder)? */
export function isInitiated(
  last: { lastInboundAt: string | null; lastOutboundAt: string | null },
  now: Date,
): boolean {
  if (!last.lastInboundAt) return true
  const inbound = Date.parse(last.lastInboundAt)
  if (now.getTime() - inbound < 86_400_000) return false
  return last.lastOutboundAt !== null && Date.parse(last.lastOutboundAt) > inbound
}

/** 0 = pode enviar agora; senão, segundos até a janela abrir. */
export function secondsUntilWindow(
  protection: Protection,
  timeZone: string,
  initiated: boolean,
  now: Date,
): number {
  const tz = protection.timezone ?? timeZone
  const local = new TZDate(now.getTime(), tz)
  const from = initiated ? protection.initiateFrom : protection.replyFrom
  const to = initiated ? protection.initiateTo : protection.replyTo
  const at = (offset: number, hour: number) =>
    new TZDate(local.getFullYear(), local.getMonth(), local.getDate() + offset, hour, 0, 0, tz)
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = at(offset, 12).getDay()
    const allowed =
      !initiated || (day === 0 ? protection.sundays : protection.initiateDays.includes(day))
    if (!allowed || now.getTime() >= at(offset, to).getTime()) continue
    return Math.max(0, Math.ceil((at(offset, from).getTime() - now.getTime()) / 1000))
  }
  return 86_400
}

// Link de reunião muda a cada conversa: não faz um texto ser "outro" (spinning/engine.ts do Deskcomm).
const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/https:\/\/meet\.google\.com\/[a-z0-9-]+\/?/g, '[meet-link]')
    .replace(/\s+/g, ' ')
    .trim()

// Link de pagamento, Pix, checkout ou cobrança repete-se legitimamente (allowlist do spinning do Deskcomm).
const EXEMPT = /https?:\/\/\S*(pay|pag|checkout|pix|boleto|cobranc)/i

/** Mesma coisa (quase) que já saiu várias vezes por este número? `recent`: mais novas primeiro. */
export function isRepeated(text: string, recent: string[], protection: Protection): boolean {
  const mine = normalize(text)
  // "Sim", "Bom dia!": texto curto repete-se naturalmente.
  if (mine.length <= 15 || EXEMPT.test(mine)) return false
  const words = new Set(mine.split(' '))
  const copies = recent.slice(0, protection.repeatWindow).filter((other) => {
    const theirs = new Set(normalize(other).split(' '))
    const shared = [...words].filter((w) => theirs.has(w)).length
    return shared / (words.size + theirs.size - shared) >= protection.repeatSimilarity
  })
  return copies.length >= protection.repeatCopies
}

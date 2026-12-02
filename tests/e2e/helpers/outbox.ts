// Caixa de saída dos e-mails em teste (EMAIL_TRANSPORT=log): um arquivo JSONL que o app grava
// e os testes leem. O playwright.config.ts passa o mesmo caminho ao servidor.
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const OUTBOX_FILE =
  process.env.EMAIL_OUTBOX_FILE ?? join(tmpdir(), 'clinic-ai-e2e-outbox.jsonl')

export type OutboxMessage = { to: string; subject: string; html: string; text: string; at: string }

export function readOutbox(to?: string): OutboxMessage[] {
  if (!existsSync(OUTBOX_FILE)) return []
  const lines = readFileSync(OUTBOX_FILE, 'utf8').split('\n').filter(Boolean)
  const all = lines.map((l) => JSON.parse(l) as OutboxMessage)
  return to ? all.filter((m) => m.to.toLowerCase() === to.toLowerCase()) : all
}

/** Primeiro link /auth/accept do texto da mensagem. */
export function acceptLink(message: OutboxMessage): string {
  const m = /https?:\/\/[^\s]*\/auth\/accept\?[^\s]+/.exec(message.text)
  if (!m) throw new Error('mensagem sem link /auth/accept')
  return m[0]
}

export async function waitForOutbox(to: string, count: number, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const found = readOutbox(to)
    if (found.length >= count) return found
    await new Promise((r) => setTimeout(r, 250))
  }
  return readOutbox(to)
}

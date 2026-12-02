// SÓ SERVIDOR. Envio de e-mail pela API HTTP do Resend (fetch, sem SDK). O Auth (GoTrue) só lê
// SMTP do ambiente, então o app envia e o Auth apenas gera o link (auth.admin.generateLink).
// Nunca registra a chave nem o destinatário.
import { appendFileSync } from 'node:fs'

export type EmailConfig = {
  apiKey: string
  fromEmail: string
  fromName: string | null
  replyTo: string | null
}

export type EmailMessage = { to: string; subject: string; html: string; text: string }

export type SendResult =
  | { ok: true; id: string }
  | { ok: false; error: 'not_configured' | 'provider_error' | 'invalid_recipient' }

export type SendDeps = { fetch?: typeof fetch; config?: EmailConfig | null }

const RESEND_URL = 'https://api.resend.com/emails'
const TIMEOUT_MS = 10_000
// Simples de propósito, e sem espaço nem quebra de linha (evita injeção de cabeçalho).
const RECIPIENT = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/

export function formatFrom(config: Pick<EmailConfig, 'fromEmail' | 'fromName'>): string {
  const name = (config.fromName ?? '').replace(/[\r\n<>"]/g, '').trim()
  return name ? `${name} <${config.fromEmail}>` : config.fromEmail
}

export async function sendEmail(msg: EmailMessage, deps: SendDeps = {}): Promise<SendResult> {
  if (process.env.EMAIL_TRANSPORT === 'log') {
    // Só para testes: grava a mensagem inteira (com link) num arquivo. Nunca em produção.
    // Em produção só com a flag explícita, definida apenas pela config do Playwright (E2E do CI).
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.EMAIL_ALLOW_LOG_IN_PRODUCTION !== '1'
    ) {
      throw new Error('EMAIL_TRANSPORT=log não é permitido em produção')
    }
    if (msg.to.length > 320 || !RECIPIENT.test(msg.to)) {
      return { ok: false, error: 'invalid_recipient' }
    }
    const file = process.env.EMAIL_OUTBOX_FILE || '.email-outbox.jsonl'
    appendFileSync(file, JSON.stringify({ ...msg, at: new Date().toISOString() }) + '\n')
    return { ok: true, id: 'log' }
  }

  if (msg.to.length > 320 || !RECIPIENT.test(msg.to)) {
    return { ok: false, error: 'invalid_recipient' }
  }
  // Sem config injetada, lê do banco (ou do ambiente). Import tardio: o teste unitário não precisa do Supabase.
  const config =
    deps.config !== undefined ? deps.config : await (await import('./settings')).getEmailConfig()
  if (!config) return { ok: false, error: 'not_configured' }

  const doFetch = deps.fetch ?? fetch
  try {
    const res = await doFetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: formatFrom(config),
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(config.replyTo ? { reply_to: config.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return { ok: false, error: 'provider_error' }
    const body = (await res.json().catch(() => ({}))) as { id?: unknown }
    return { ok: true, id: typeof body.id === 'string' ? body.id : '' }
  } catch {
    return { ok: false, error: 'provider_error' }
  }
}

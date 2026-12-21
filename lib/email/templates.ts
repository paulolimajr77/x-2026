// Textos dos e-mails da plataforma. O texto vem de messages/<idioma>.json › emails (i18n);
// todo valor que entra no HTML é escapado. O e-mail NUNCA leva dado de saúde.
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

export type EmailLocale = 'pt-BR' | 'pt-PT'

export type TemplateInput = {
  locale: EmailLocale
  clinicName?: string
  actionUrl?: string
  personalMessage?: string
  /** Valores extras do texto ({percent}, {left}...). */
  vars?: Record<string, string>
}

export type Rendered = { subject: string; html: string; text: string }

const CATALOG = { 'pt-BR': ptBR.emails, 'pt-PT': ptPT.emails }
const AI_REASONS: Record<EmailLocale, Record<string, string>> = {
  'pt-BR': ptBR.aiSettings.reasons,
  'pt-PT': ptPT.aiSettings.reasons,
}

type Block = { subject: string; heading: string; body: string; button?: string }

const escapeHtml = (v: string) =>
  v
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const fill = (tpl: string, vars: Record<string, string>, esc: (v: string) => string) =>
  tpl.replace(/\{(\w+)\}/g, (_, k: string) => esc(vars[k] ?? ''))

function render(
  kind:
    | 'invite'
    | 'addedToClinic'
    | 'resetPassword'
    | 'test'
    | 'intake'
    | 'aiBudget'
    | 'aiBudgetOver'
    | 'aiFallback'
    | 'aiReplyCap'
    | 'aiAutomaticInterlocutor'
    | 'aiNoCredit'
    | 'aiNoCreditIncluded'
    | 'aiPlatformDry',
  input: TemplateInput,
): Rendered {
  const cat = CATALOG[input.locale] ?? CATALOG['pt-BR']
  const block = cat[kind] as Block
  const vars = { ...input.vars, clinicName: input.clinicName ?? '' }
  // "Se você não esperava, ignore" não vale para aviso de funcionamento.
  const ignore = kind.startsWith('ai') ? '' : cat.common.ignore
  const subject = fill(block.subject, vars, (v) => v).replace(/[\r\n]+/g, ' ')
  const heading = fill(block.heading, vars, escapeHtml)
  const bodyHtml = fill(block.body, vars, escapeHtml)
  const bodyText = fill(block.body, vars, (v) => v)
  const url = input.actionUrl
  const message = input.personalMessage?.trim()

  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1c2b33">`,
    `<h1 style="font-size:20px">${heading}</h1>`,
    `<p>${bodyHtml}</p>`,
    message ? `<p style="white-space:pre-line">${escapeHtml(message)}</p>` : '',
    url && block.button
      ? `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#fff;border-radius:6px;text-decoration:none">${escapeHtml(block.button)}</a></p>` +
        `<p style="font-size:12px;color:#5b6b73">${escapeHtml(cat.common.linkFallback)}<br>${escapeHtml(url)}</p>`
      : '',
    ignore ? `<p style="font-size:12px;color:#5b6b73">${escapeHtml(ignore)}</p>` : '',
    `</div>`,
  ].join('')

  const text = [
    fill(block.heading, vars, (v) => v),
    '',
    bodyText,
    message ? `\n${message}` : '',
    url && block.button ? `\n${block.button}: ${url}` : '',
    ignore ? `\n${ignore}` : '',
  ].join('\n')

  return { subject, html, text }
}

export const inviteEmail = (i: TemplateInput) => render('invite', i)
export const addedToClinicEmail = (i: TemplateInput) => render('addedToClinic', i)
export const resetPasswordEmail = (i: TemplateInput) => render('resetPassword', i)
export const testEmail = (i: TemplateInput) => render('test', i)
/** Convite para o paciente completar o cadastro (1.12). Sem dado de saúde. */
export const intakeEmail = (i: TemplateInput) => render('intake', i)

/** Aviso de 80% ou 100% da IA incluída (2.7). */
export const aiBudgetEmail = (
  i: TemplateInput & { percent: number; used: string; total: string },
) => {
  // Aos 100% a chamada pode ter sido recusada por não caber, com gasto abaixo da cota.
  const kind = i.percent >= 100 ? 'aiBudgetOver' : 'aiBudget'
  return render(kind, { ...i, vars: { percent: `${i.percent}`, used: i.used, total: i.total } })
}

/** A chave da clínica falhou e a IA incluída respondeu (2.7). */
export const aiFallbackEmail = (
  i: TemplateInput & { name: string | null; reason: string; left: string },
) => {
  const reasons = AI_REASONS[i.locale] ?? AI_REASONS['pt-BR']
  // O espaço vai no valor: chave sem nome não deixa buraco na frase.
  const name = i.name ? ` ${i.name}` : ''
  const reason = reasons[i.reason] ?? reasons.unknown
  return render('aiFallback', { ...i, vars: { name, reason, left: i.left } })
}

/** O provedor está sem saldo e ninguém respondeu (2.8r). A chave incluída é nossa, não da clínica. */
export const aiNoCreditEmail = (
  i: TemplateInput & { source: 'included' | 'own'; name: string | null },
) => {
  if (i.source === 'included') return render('aiNoCreditIncluded', i)
  return render('aiNoCredit', { ...i, vars: { name: i.name ? ` ${i.name}` : '' } })
}

/** O teto de respostas pausou a IA numa conversa (2.13). Sem nome nem texto de paciente. */
export const aiReplyCapEmail = (i: TemplateInput & { minutes: number }) =>
  render('aiReplyCap', { ...i, vars: { minutes: String(i.minutes) } })

/** Parece haver um robô do outro lado: a IA foi pausada na conversa (2.13). */
export const aiAutomaticInterlocutorEmail = (i: TemplateInput & { minutes: number }) =>
  render('aiAutomaticInterlocutor', { ...i, vars: { minutes: String(i.minutes) } })

/** A chave incluída (nossa) ficou sem saldo: vai para quem administra a plataforma (dono, 16/12). */
export const aiPlatformDryEmail = (i: TemplateInput) => render('aiPlatformDry', i)

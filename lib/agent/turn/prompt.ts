// O que vai ao modelo: regras fixas, versão, fatos curtos da clínica e o histórico cortado.
// O texto do paciente só entra como mensagem `user`, nunca no system.
import type { ModelMessage } from '@/lib/ai/turn-tool'
import { formatInstant } from '@/lib/dates'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'
import type { AgentCandidate, TurnContext } from './contract'

export const turnTexts = (locale: string) => (locale === 'pt-PT' ? ptPT : ptBR).agentTurn

const fill = (template: string, value: string) => template.replace(/\{\w+\}/, () => value)

export function systemPrompt(
  context: TurnContext,
  agent: AgentCandidate,
  now: Date,
  /** Bloco do índice dos materiais (só no modo direto); vazio deixa o prompt como era. */
  knowledgeIndex = '',
): string {
  const { clinic, messages } = context
  const t = turnTexts(clinic.locale)
  const { config } = agent
  const firstReply = messages.every((m) => m.from === 'patient')
  return [
    t.rules,
    config.system_prompt,
    fill(t.name, config.display_name),
    fill(t.clinic, clinic.name),
    clinic.address && fill(t.address, clinic.address),
    clinic.phone && fill(t.phone, clinic.phone),
    fill(t.now, formatInstant(now, clinic.locale, clinic.timezone, 'weekdayDayMonthTime')),
    firstReply && config.greeting && fill(t.greeting, config.greeting),
    knowledgeIndex && `${knowledgeIndex}\n${t.knowledgeData}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

// ~4 caracteres por token.
const CHARS_PER_TOKEN = 4

/** As últimas N mensagens que cabem no teto de tokens; a mais nova entra sempre (cortada). */
export function history(context: TurnContext, agent: AgentCandidate): ModelMessage[] {
  const { history_message_window: count, history_token_window: tokens } = agent.config
  let left = tokens * CHARS_PER_TOKEN
  const kept: ModelMessage[] = []
  for (const message of context.messages.slice(-count).reverse()) {
    if (kept.length > 0 && message.text.length > left) break
    const content = message.text.slice(0, left)
    left -= content.length
    kept.unshift({ role: message.from === 'patient' ? 'user' : 'assistant', content })
  }
  return kept
}

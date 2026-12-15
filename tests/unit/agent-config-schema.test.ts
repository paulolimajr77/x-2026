import { describe, expect, it } from 'vitest'
import {
  agentSettingsSchema,
  publishErrorKey,
  triggerConfigSchema,
} from '@/lib/ai/agents/validation'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const id = '2f3b6f0a-6d3e-4f57-9b0a-2b7f1d7f9a11'

describe('trigger_config ("Quando entra em ação")', () => {
  it('{} vale (todos, 24 h) e a forma completa também', () => {
    expect(triggerConfigSchema.safeParse({}).success).toBe(true)
    expect(
      triggerConfigSchema.safeParse({
        audience: 'patients',
        origin_channel_ids: [id],
        business_hours_only: true,
        use_holidays: false,
        after_hours: 'notice',
        after_hours_notice: 'Voltamos às 9h.',
      }).success,
    ).toBe(true)
  })

  it('recusa chave desconhecida, tipo errado, valor fora da lista e excesso', () => {
    const bad = [
      { keyword_regex: 'oi' },
      { ignore_groups: false },
      { audience: 'todos' },
      { audience: 1 },
      { business_hours_only: 'sim' },
      { use_holidays: 1 },
      { after_hours: 'responder' },
      { after_hours_notice: 5 },
      { after_hours_notice: 'a'.repeat(501) },
      { origin_channel_ids: 'x' },
      { origin_channel_ids: ['x'] },
      { origin_channel_ids: Array.from({ length: 51 }, () => id) },
    ]
    for (const input of bad) {
      expect(triggerConfigSchema.safeParse(input).success, JSON.stringify(input)).toBe(false)
    }
  })

  it('aceita o aviso no limite de 500', () => {
    expect(triggerConfigSchema.safeParse({ after_hours_notice: 'a'.repeat(500) }).success).toBe(
      true,
    )
  })
})

describe('campos novos da versão (faixas do desenho)', () => {
  const range = (field: string, lo: number, hi: number) => {
    expect(agentSettingsSchema.safeParse({ [field]: lo }).success, `${field}=${lo}`).toBe(true)
    expect(agentSettingsSchema.safeParse({ [field]: hi }).success, `${field}=${hi}`).toBe(true)
    expect(agentSettingsSchema.safeParse({ [field]: lo - 1 }).success, `${field}=${lo - 1}`).toBe(
      false,
    )
    expect(agentSettingsSchema.safeParse({ [field]: hi + 1 }).success, `${field}=${hi + 1}`).toBe(
      false,
    )
    expect(
      agentSettingsSchema.safeParse({ [field]: 1.5 + lo }).success,
      `${field} fracionado`,
    ).toBe(false)
  }

  it('cada número aceita os extremos e recusa o passo de fora', () => {
    range('split_max_messages', 1, 5)
    range('reply_rest_ms', 0, 600000)
    range('team_pause_minutes', 5, 1440)
    range('max_actions', 1, 25)
    range('max_reply_chars', 200, 2000)
    range('reply_cap_count', 3, 50)
    range('reply_cap_minutes', 1, 1440)
    range('reply_cap_pause_minutes', 5, 1440)
    // O desenho estreita as faixas que o banco herdou da 2.9.
    range('max_steps', 2, 12)
    range('inbound_debounce_ms', 3000, 30000)
  })

  it('espera e intervalo entre respostas podem ficar sem valor (padrão do sistema)', () => {
    expect(agentSettingsSchema.safeParse({ inbound_debounce_ms: null }).success).toBe(true)
    expect(agentSettingsSchema.safeParse({ reply_min_interval_ms: null }).success).toBe(true)
    expect(agentSettingsSchema.safeParse({ reply_min_interval_ms: 600001 }).success).toBe(false)
  })

  it('aviso e apresentação: espaços viram nulo e há teto', () => {
    expect(agentSettingsSchema.parse({ handoff_notice: '   ' }).handoff_notice).toBeNull()
    expect(agentSettingsSchema.parse({ greeting: '  Olá  ' }).greeting).toBe('Olá')
    expect(agentSettingsSchema.safeParse({ handoff_notice: 'a'.repeat(500) }).success).toBe(true)
    expect(agentSettingsSchema.safeParse({ handoff_notice: 'a'.repeat(501) }).success).toBe(false)
    expect(agentSettingsSchema.safeParse({ greeting: 'a'.repeat(300) }).success).toBe(true)
    expect(agentSettingsSchema.safeParse({ greeting: 'a'.repeat(301) }).success).toBe(false)
  })

  it('frases a ignorar: até 20, cada uma com 1 a 100 caracteres', () => {
    const phrases = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`)
    expect(agentSettingsSchema.safeParse({ ignored_phone_phrases: phrases(20) }).success).toBe(true)
    expect(agentSettingsSchema.safeParse({ ignored_phone_phrases: phrases(21) }).success).toBe(
      false,
    )
    expect(
      agentSettingsSchema.safeParse({ ignored_phone_phrases: ['a'.repeat(100)] }).success,
    ).toBe(true)
    expect(
      agentSettingsSchema.safeParse({ ignored_phone_phrases: ['a'.repeat(101)] }).success,
    ).toBe(false)
    expect(agentSettingsSchema.safeParse({ ignored_phone_phrases: ['  '] }).success).toBe(false)
  })

  it('"quando enviar" só aceita as duas opções', () => {
    for (const field of ['send_intake_form_when', 'send_payment_details_when']) {
      expect(agentSettingsSchema.safeParse({ [field]: 'first_visit' }).success).toBe(true)
      expect(agentSettingsSchema.safeParse({ [field]: 'always' }).success).toBe(true)
      expect(agentSettingsSchema.safeParse({ [field]: 'never' }).success).toBe(false)
    }
  })

  it('as chaves do administrador não passam por aqui', () => {
    for (const key of [
      'charge_on_booking',
      'charge_on_booking_by',
      'charge_on_booking_at',
      'register_dependent',
      'register_dependent_by',
      'register_dependent_at',
    ]) {
      expect(agentSettingsSchema.safeParse({ [key]: true }).success, key).toBe(false)
    }
  })

  it('campo desconhecido é recusado e {} é um rascunho sem mudança', () => {
    expect(agentSettingsSchema.safeParse({ nao_existe: 1 }).success).toBe(false)
    expect(agentSettingsSchema.safeParse({}).success).toBe(true)
  })
})

describe('erros do banco desta tarefa', () => {
  it('cada código vira uma chave de tela que existe em pt-BR e pt-PT', () => {
    const expected: Record<string, string> = {
      invalid_trigger_config: 'invalidTriggerConfig',
      admin_key_forbidden: 'adminKeyForbidden',
      invalid_key: 'invalidKey',
      invalid_priority: 'invalidPriority',
    }
    for (const [code, key] of Object.entries(expected)) {
      expect(publishErrorKey({ message: code })).toBe(key)
      for (const messages of [ptBR, ptPT]) {
        const errors = (messages as { agents: { errors: Record<string, string> } }).agents.errors
        expect(errors[key], `${key}`).toBeTruthy()
      }
    }
  })

  it('as chaves de mensagem dos esquemas existem nos dois idiomas', () => {
    const keys = ['invalidRange', 'noticeTooLong', 'greetingTooLong', 'phrasesInvalid']
    for (const messages of [ptBR, ptPT]) {
      const errors = (messages as { agents: { errors: Record<string, string> } }).agents.errors
      for (const key of keys) expect(errors[key], key).toBeTruthy()
    }
  })
})

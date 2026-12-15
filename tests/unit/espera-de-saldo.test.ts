// Provedor sem saldo: a resposta espera a recarga. Porte de tests/unit/espera-de-saldo.test.ts e
// tests/invariants/espera-de-saldo.test.ts do Deskcomm (4e3f6b12b4). O aviso aqui é o
// ai_note_fallback com e-mail (ai-call-notices.test.ts); "já respondido" é da 2.11a.
import { describe, expect, it, vi } from 'vitest'
import type { QueueDb } from '@/lib/queue/claim'
import {
  adiarAteORecarregar,
  deveEsperarSaldo,
  intervaloDaEspera,
  JANELA_DA_ESPERA_MS,
  provedorSemSaldo,
} from '@/lib/queue/espera-de-saldo'

const ANTHROPIC =
  'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'
const OPENAI = 'You exceeded your current quota, please check your plan and billing details.'
const NOW = Date.parse('2026-09-24T12:48:49Z')
const createdAgo = (ms: number) => ({ createdAt: new Date(NOW - ms).toISOString() })

describe('qual erro é falta de saldo', () => {
  it('a frase da Anthropic (400) e as da OpenAI (429), com o provedor certo', () => {
    expect(provedorSemSaldo(Object.assign(new Error(ANTHROPIC), { statusCode: 400 }))).toBe(
      'anthropic',
    )
    expect(provedorSemSaldo(new Error(OPENAI))).toBe('openai')
    expect(provedorSemSaldo(new Error('429 {"error":{"code":"insufficient_quota"}}'))).toBe(
      'openai',
    )
  })

  it("a frase 'no credits remaining', embrulhada no erro de retentativa do SDK", () => {
    const retry = new Error(
      'Failed after 3 attempts. Last error: AI_APICallError: You have no credits remaining. Add credits to continue using the API.',
    )
    expect(provedorSemSaldo(retry)).toBe('openai')
  })

  it('reconhece o erro do provedor na causa', () => {
    const wrapped = new Error('Failed after 3 attempts', { cause: new Error(ANTHROPIC) })
    expect(provedorSemSaldo(wrapped)).toBe('anthropic')
  })

  it('não confunde com limite de ritmo, chave recusada nem pedido malformado', () => {
    expect(provedorSemSaldo(new Error('429 rate limit reached for tokens (TPM)'))).toBeNull()
    expect(provedorSemSaldo(new Error('API key is invalid.'))).toBeNull()
    expect(provedorSemSaldo(new Error('messages: at least one message is required'))).toBeNull()
    expect(provedorSemSaldo('socket hang up')).toBeNull()
  })
})

describe('quando esperar a recarga', () => {
  it('espera enquanto o job tem menos de 6 horas; depois, o caminho comum', () => {
    expect(deveEsperarSaldo(createdAgo(0), 'no_credit', NOW)).toBe(true)
    expect(deveEsperarSaldo(createdAgo(JANELA_DA_ESPERA_MS - 1), 'no_credit', NOW)).toBe(true)
    expect(deveEsperarSaldo(createdAgo(JANELA_DA_ESPERA_MS), 'no_credit', NOW)).toBe(false)
  })

  it('nunca espera por outro erro', () => {
    expect(deveEsperarSaldo(createdAgo(0), 'rate_limited', NOW)).toBe(false)
    expect(deveEsperarSaldo(createdAgo(0), null, NOW)).toBe(false)
  })

  it('a cada 2 min na primeira meia hora e a cada 10 min depois', () => {
    expect(intervaloDaEspera(createdAgo(0), NOW)).toBe(120_000)
    expect(intervaloDaEspera(createdAgo(29 * 60_000), NOW)).toBe(120_000)
    expect(intervaloDaEspera(createdAgo(30 * 60_000), NOW)).toBe(600_000)
  })

  it('adiar volta à fila sem gastar tentativa, com o motivo marcado', async () => {
    const fail = vi.fn(async () => {})
    const lease = { id: 1, worker: 'w1', claimedAt: 'm' }
    await adiarAteORecarregar({ fail } as unknown as QueueDb, createdAgo(0), lease, NOW)
    expect(fail).toHaveBeenCalledWith(lease, null, 120, { waitReason: 'waiting_credit' })
  })
})

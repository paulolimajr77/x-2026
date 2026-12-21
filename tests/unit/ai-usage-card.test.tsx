// @vitest-environment jsdom
// "Usado este mês": o gasto de IA aparece em fração de centavo, no idioma da clínica (2.0r, P1).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AiUsageSummary, type AiUsage } from '@/components/settings/ai/AiUsageCard'

const mock = vi.hoisted(() => ({ locale: 'pt-BR' }))
vi.mock('next-intl', () => ({
  useLocale: () => mock.locale,
  // Devolve "chave|valores" para o teste ler o que a tela mandou formatar.
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    `${key}|${Object.values(values ?? {}).join('|')}`,
}))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org' }))
vi.mock('@/lib/ai/actions', () => ({ testAiReply: vi.fn() }))

const usage = (over: Partial<AiUsage>): AiUsage =>
  ({
    included_used_micros: 584,
    own_used_micros: 0,
    allowance_usd_cents: 0,
    unpriced_calls: 0,
    blocked_calls: 0,
    fallback_calls: 0,
    avg_turn_input_tokens: 0,
    ...over,
  }) as AiUsage

afterEach(() => {
  cleanup()
  mock.locale = 'pt-BR'
})

it('4 turnos de US$ 0,0006 não aparecem como US$ 0,01', () => {
  render(<AiUsageSummary usage={usage({ included_used_micros: 584 })} />)
  expect(screen.getByTestId('ai-usage').textContent).toContain('US$ 0,000584')
  expect(screen.getByTestId('ai-usage').textContent).not.toContain('US$ 0,01')
})

it('a linha das chaves próprias também mostra a fração', () => {
  render(<AiUsageSummary usage={usage({ own_used_micros: 600 })} />)
  expect(screen.getByTestId('ai-usage').textContent).toContain('US$ 0,0006')
})

it('cota e gasto seguem o idioma da clínica (pt-PT e pt-BR)', () => {
  mock.locale = 'pt-PT'
  render(
    <AiUsageSummary
      usage={usage({ included_used_micros: 1_234_560_000, allowance_usd_cents: 500_000 })}
    />,
  )
  const text = screen.getByTestId('ai-usage').textContent ?? ''
  // pt-PT agrupa milhar com espaço fino; pt-BR com ponto: o que importa é o número ter saído do Intl do idioma.
  expect(text).toMatch(/US\$ 1\D?234,56/)
  expect(text).toMatch(/US\$ 5\D?000,00/)
})

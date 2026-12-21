// @vitest-environment jsdom
// "Fontes (n)" na bolha da IA (2.12e PR B): de onde veio a resposta. Só aparece quando o traço
// guardou citações e só na mensagem da IA; abre o material e o trecho.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ThreadMessage } from '@/lib/inbox/types'

vi.mock('next-intl', () => ({
  useLocale: () => 'pt-PT',
  useTranslations: () =>
    Object.assign((key: string, values?: Record<string, unknown>) => `${key}${values?.n ?? ''}`, {
      has: () => true,
    }),
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { MessageBubble } from '@/components/inbox/MessageBubble'
import { citationsOf } from '@/lib/inbox/citations'

const citations = [
  { material: 'Tabela de preços', text: 'Consulta de fisioterapia: 40 euros.', similarity: 0.82 },
  { material: 'FAQ', text: 'Abrimos às 9h.' },
]
const message = (over: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id: 'm1',
  direction: 'out',
  author_kind: 'agent',
  author_name: '',
  message_text: 'São 40 euros.',
  media_kind: 'none',
  transcript: '',
  citations,
  status: 'sent',
  error_code: '',
  created_at: '2026-12-01T10:00:00.000Z',
  event_kind: '',
  event_detail: null,
  target_name: '',
  ...over,
})
const bubble = (m: ThreadMessage) =>
  render(
    <TooltipProvider>
      <ul>
        <MessageBubble message={m} contactName="Rui" timezone="Europe/Lisbon" onRetry={null} />
      </ul>
    </TooltipProvider>,
  )
// O Radix mede o tamanho do aviso; o jsdom não tem ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
afterEach(cleanup)

it('mostra "Fontes (2)" e, ao abrir, o material e o trecho de cada fonte', () => {
  bubble(message())
  fireEvent.click(screen.getByRole('button', { name: /sources2/ }))
  expect(screen.getByText('Tabela de preços')).toBeTruthy()
  expect(screen.getByText('Consulta de fisioterapia: 40 euros.')).toBeTruthy()
  expect(screen.getByText('FAQ')).toBeTruthy()
})

it('resposta sem busca (citações nulas) não mostra "Fontes"', () => {
  bubble(message({ citations: null }))
  expect(screen.queryByRole('button', { name: /sources/ })).toBeNull()
})

it('mensagem da equipe nunca mostra "Fontes", mesmo que o servidor mande citações', () => {
  bubble(message({ author_kind: 'user', author_name: 'Ana' }))
  expect(screen.queryByRole('button', { name: /sources/ })).toBeNull()
})

it('citationsOf ignora lixo: texto vazio, item sem material, valor que não é lista', () => {
  expect(citationsOf(null)).toEqual([])
  expect(citationsOf('x')).toEqual([])
  expect(citationsOf({ material: 'a' })).toEqual([])
  expect(
    citationsOf([{ material: 'A', text: 'ok' }, { material: '', text: 'x' }, { material: 'B' }, 3]),
  ).toEqual([{ material: 'A', text: 'ok' }])
})

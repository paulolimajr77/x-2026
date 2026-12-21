// @vitest-environment jsdom
// Linha "a IA não enviou" no fio (2.13): a trava, o texto barrado recolhido e sempre como texto puro.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ThreadEvent } from '@/lib/inbox/types'

vi.mock('next-intl', () => ({
  useTranslations: () =>
    Object.assign((key: string, v?: Record<string, string>) => `${key}${v?.gate ?? ''}`, {
      has: (key: string) => key.endsWith('.lgpd'),
    }),
}))

import { EventLine } from '@/components/inbox/EventLine'

const event = (over: Partial<ThreadEvent> = {}): ThreadEvent => ({
  id: 'e1',
  created_at: '2026-12-01T10:00:00.000Z',
  event_kind: 'ai_veto',
  author_name: null,
  target_name: null,
  event_detail: { gate: 'lgpd', text: 'Seu exame deu <script>x</script>' },
  ...over,
})
afterEach(cleanup)

it('mostra a trava e deixa o texto barrado recolhido', () => {
  render(<EventLine event={event()} />)
  expect(screen.getByText('events.ai_veto.lineevents.ai_veto.gates.lgpd')).toBeTruthy()
  expect(screen.queryByText(/Seu exame/)).toBeNull()
  expect(screen.getByRole('button', { name: 'events.ai_veto.show' })).toBeTruthy()
})

it('ao abrir mostra o texto, e <script> aparece literal', () => {
  const { container } = render(<EventLine event={event()} />)
  fireEvent.click(screen.getByRole('button', { name: 'events.ai_veto.show' }))
  expect(screen.getByText('Seu exame deu <script>x</script>')).toBeTruthy()
  expect(container.querySelector('script')).toBeNull()
})

it('trava sem nome legível cai no nome cru', () => {
  render(<EventLine event={event({ event_detail: { gate: 'nova', text: 't' } })} />)
  expect(screen.getByText('events.ai_veto.linenova')).toBeTruthy()
})

it('evento de outro tipo não mostra o botão', () => {
  render(<EventLine event={event({ event_kind: 'ai_handoff', event_detail: null })} />)
  expect(screen.queryByRole('button')).toBeNull()
})

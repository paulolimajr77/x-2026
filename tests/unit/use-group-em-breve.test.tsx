// @vitest-environment jsdom
// Grupo de usos de IA: ponto sem chamador aparece "Em breve" e sem escolha de modelo; ponto vivo
// segue com a escolha; kb_search avisa que hoje só roda no "Testar busca" (2.0r, P6).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { UseGroup } from '@/components/settings/ai/UseGroup'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { UseView } from '@/components/settings/ai/view'

vi.mock('next-intl', () => ({
  useLocale: () => 'pt-BR',
  useTranslations: () => (key: string) => key,
}))
vi.mock('@/components/settings/ai/ModelPicker', () => ({
  ModelPicker: () => <i data-testid="picker" />,
}))

afterEach(cleanup)
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const use = (point: UseView['point']): UseView => ({
  point,
  moduleOn: true,
  label: 'included',
  now: { model: 'gpt-x', source: 'included' },
  own: null,
})
const actions = { setPoint: vi.fn(), resetPoint: vi.fn() }

const mount = (role: 'media' | 'attend' | 'memory', uses: UseView[]) => {
  render(
    <TooltipProvider>
      <UseGroup role={role} uses={uses} credentials={[]} canEdit actions={actions} />
    </TooltipProvider>,
  )
  fireEvent.click(screen.getByTestId(`ai-advanced-${role}`))
}

it('grupo só com pontos sem chamador diz "Em breve" e não oferece escolha de modelo', () => {
  mount('media', [use('audio_transcribe'), use('image_describe')])
  expect(screen.getByText('group.allSoon')).not.toBeNull()
  expect(screen.queryAllByTestId('ai-point-key')).toHaveLength(0)
  expect(screen.queryAllByTestId('picker')).toHaveLength(0)
  expect(screen.getAllByText('group.soon').length).toBeGreaterThanOrEqual(3)
  // O "?" do ponto explica o motivo.
  expect(screen.getAllByRole('button', { name: /help/i }).length).toBeGreaterThanOrEqual(2)
})

it('grupo misto: o ponto vivo continua com a escolha; o resto espera', () => {
  mount('attend', [use('agent_turn'), use('followup_turn')])
  expect(screen.queryByText('group.allSoon')).toBeNull()
  expect(screen.getAllByTestId('ai-point-key')).toHaveLength(1)
  expect(screen.getByTestId('ai-point-followup_turn').textContent).toContain('group.soon')
  expect(screen.getByTestId('ai-point-agent_turn').textContent).not.toContain('group.soon')
})

it('kb_search segue com a escolha e avisa que só roda no "Testar busca"', () => {
  mount('memory', [use('kb_index'), use('kb_search')])
  expect(screen.getAllByTestId('ai-point-key')).toHaveLength(2)
  expect(screen.getByTestId('ai-point-kb_search').textContent).toContain('group.onlyTest')
  expect(screen.getByTestId('ai-point-kb_index').textContent).not.toContain('group.onlyTest')
})

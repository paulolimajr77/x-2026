// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import messages from '@/messages/pt-BR.json'
import type { AgentDetail } from '@/lib/ai/agents/read'

const setAgentMode = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai/agents/actions', () => ({ setAgentMode, setAgentPaused: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org-1' }))
vi.mock('@/components/agents/PauseToggle', () => ({ PauseToggle: () => null }))

import { AgentHeaderActions } from '@/components/agents/AgentHeaderActions'
import { AssistedBanner } from '@/components/agents/AssistedBanner'
import { PerformanceSoon } from '@/components/agents/PerformanceSoon'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(node: ReactNode) {
  const el = document.createElement('div')
  document.body.append(el)
  act(() =>
    createRoot(el).render(
      <NextIntlClientProvider locale="pt-BR" messages={messages}>
        <TooltipProvider>{node}</TooltipProvider>
      </NextIntlClientProvider>,
    ),
  )
  return el
}

beforeEach(() => {
  document.body.innerHTML = ''
  setAgentMode.mockReset()
})

it('"Assistido" aparece desabilitado com "Em breve" e "?"; "Automático" segue ligável', () => {
  const el = mount(
    <AgentHeaderActions agent={{ id: 'a', mode: 'automatic' } as AgentDetail} canEdit />,
  )
  const buttons = [...el.querySelectorAll('button[aria-pressed]')] as HTMLButtonElement[]
  const assisted = buttons.find((b) => b.textContent?.includes('Assistido'))!
  const automatic = buttons.find((b) => b.textContent?.includes('Automático'))!
  expect(assisted.disabled).toBe(true)
  expect(assisted.textContent).toContain('Em breve')
  expect(automatic.disabled).toBe(false)
  expect(el.querySelector('button[aria-label]')).not.toBeNull()
})

it('a faixa do agente em Assistido avisa e volta ao automático pela confirmação', async () => {
  setAgentMode.mockResolvedValue({ ok: true })
  const el = mount(<AssistedBanner agentId="a" canEdit />)
  expect(el.textContent).toContain('A IA não está respondendo')
  const back = [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Voltar ao automático'),
  )!
  await act(async () => back.click())
  const confirm = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === 'Automático',
  )!
  await act(async () => confirm.click())
  expect(setAgentMode).toHaveBeenCalledWith('org-1', 'a', 'automatic')
})

it('Desempenho lista Execuções e Propostas como "Em breve"', () => {
  const el = mount(<PerformanceSoon />)
  expect(el.textContent).toContain('Execuções')
  expect(el.textContent).toContain('Propostas')
  expect(el.textContent?.match(/Em breve/g)?.length).toBe(2)
})

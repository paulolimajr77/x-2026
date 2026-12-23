// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import messages from '@/messages/pt-BR.json'
import type { AgentListItem } from '@/lib/ai/agents/read'

vi.mock('@/lib/ai/agents/actions', () => ({
  archiveAgent: vi.fn(),
  duplicateAgent: vi.fn(),
  renameAgent: vi.fn(),
  setAgentPaused: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org-1' }))
vi.mock('@/components/agents/CreateAgentDialog', () => ({ CreateAgentDialog: () => null }))

import { AgentsList } from '@/components/agents/AgentsList'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const agent = (id: string, name: string): AgentListItem => ({
  id,
  name,
  purpose: 'reception',
  state: 'active',
  paused: false,
  mode: 'automatic',
  liveVersion: 1,
  draftChanged: false,
  channels: [],
})
const AGENTS = [agent('a1', 'Sofia'), agent('a2', 'Marcos')]

function mount(canEdit: boolean) {
  const el = document.createElement('div')
  document.body.append(el)
  act(() =>
    createRoot(el).render(
      <NextIntlClientProvider locale="pt-BR" messages={messages}>
        <AgentsList agents={AGENTS} canEdit={canEdit} />
      </NextIntlClientProvider>,
    ),
  )
  return el
}

const hrefs = (el: HTMLElement) =>
  [...el.querySelectorAll('tbody a:not([aria-hidden])')].map((a) => a.getAttribute('href'))

function openMenu(el: HTMLElement) {
  const trigger = el.querySelector('button[aria-haspopup="menu"]')!
  act(() => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  return [...document.querySelectorAll('[role="menuitem"]')]
}

beforeEach(() => {
  document.body.innerHTML = ''
})

it('"Editar" é o 1.º item do menu e é um link para o agente', () => {
  const first = openMenu(mount(true))[0]!
  expect(first.textContent).toBe('Editar')
  expect(first.tagName).toBe('A')
  expect(first.getAttribute('href')).toBe('/ia/agentes/a1')
})

it('sem permissão de editar: não há menu nem "Editar", e a linha segue abrindo o agente', () => {
  const el = mount(false)
  expect(el.querySelector('button[aria-haspopup="menu"]')).toBeNull()
  expect(el.textContent).not.toContain('Editar')
  expect(hrefs(el)).toEqual(['/ia/agentes/a1', '/ia/agentes/a2'])
})

it('a linha achada pela busca abre pela célula toda, com um link só para o leitor de tela', () => {
  const el = mount(true)
  const input = el.querySelector('input[type="search"]') as HTMLInputElement
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setValue.call(input, 'marc')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(hrefs(el)).toEqual(['/ia/agentes/a2'])
  // Sem o <tr> como referência (Safari < 27): cada célula, menos a de ações, tem o seu link.
  for (const cell of el.querySelectorAll('tbody td:not([data-actions])')) {
    expect(cell.classList).toContain('relative')
    expect(cell.querySelector('a')!.getAttribute('href')).toBe('/ia/agentes/a2')
  }
  const covers = [...el.querySelectorAll('tbody a[aria-hidden]')]
  expect(covers.map((a) => a.getAttribute('tabindex'))).toEqual(['-1', '-1', '-1', '-1'])
})

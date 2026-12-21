// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import messages from '@/messages/pt-BR.json'

const setDisclosureText = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai/agents/actions', () => ({ setDisclosureText }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org-1' }))

import { DisclosureCard } from '@/components/agents/full/DisclosureCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(canEdit: boolean) {
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  act(() =>
    root.render(
      <NextIntlClientProvider locale="pt-BR" messages={messages}>
        <TooltipProvider>
          <DisclosureCard text="Sou a assistente virtual." canEdit={canEdit} />
        </TooltipProvider>
      </NextIntlClientProvider>,
    ),
  )
  return el
}

beforeEach(() => {
  document.body.innerHTML = ''
  setDisclosureText.mockReset()
})

it('tem o "?" e guarda o texto novo pela ação, sem gravar o que não mudou', async () => {
  setDisclosureText.mockResolvedValue({ ok: true })
  const el = mount(true)
  expect(el.querySelector('button[aria-label]')).not.toBeNull()
  const save = [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Guardar apresentação'),
  ) as HTMLButtonElement
  expect(save.disabled).toBe(true)
  const area = el.querySelector('textarea') as HTMLTextAreaElement
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    set?.call(area, 'Olá, sou a assistente virtual da clínica.')
    area.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(save.disabled).toBe(false)
  await act(async () => save.click())
  expect(setDisclosureText).toHaveBeenCalledWith(
    'org-1',
    'Olá, sou a assistente virtual da clínica.',
  )
})

it('sem permissão de editar o campo fica travado e sem botão', () => {
  const el = mount(false)
  expect((el.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true)
  expect([...el.querySelectorAll('button')].some((b) => b.textContent?.includes('Guardar'))).toBe(
    false,
  )
})

it('mostra o erro da ação', async () => {
  setDisclosureText.mockResolvedValue({ ok: false, error: 'disclosureSize' })
  const el = mount(true)
  const area = el.querySelector('textarea') as HTMLTextAreaElement
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    set?.call(area, 'x')
    area.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const save = [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Guardar apresentação'),
  ) as HTMLButtonElement
  await act(async () => save.click())
  expect(el.textContent).toContain('entre 10 e 500')
})

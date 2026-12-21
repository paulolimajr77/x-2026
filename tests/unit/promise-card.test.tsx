// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import messages from '@/messages/pt-BR.json'

const setPromiseLimits = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai/agents/actions', () => ({ setPromiseLimits }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org-1' }))

import { PromiseCard } from '@/components/agents/full/PromiseCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(canEdit: boolean, minPriceCents: number | null = null) {
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  act(() =>
    root.render(
      <NextIntlClientProvider locale="pt-BR" messages={messages}>
        <TooltipProvider>
          <PromiseCard
            limits={{ maxDiscountPercent: 0, minPriceCents }}
            currency="BRL"
            canEdit={canEdit}
          />
        </TooltipProvider>
      </NextIntlClientProvider>,
    ),
  )
  return el
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const saveButton = (el: HTMLElement) =>
  [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Salvar limites'),
  ) as HTMLButtonElement

beforeEach(() => {
  document.body.innerHTML = ''
  setPromiseLimits.mockReset()
})

it('os dois campos têm o "?" e o botão só liga quando algo muda', async () => {
  const el = mount(true, 5000)
  expect(el.querySelectorAll('button[aria-label]').length).toBeGreaterThanOrEqual(2)
  const [discount, min] = [...el.querySelectorAll('input')] as HTMLInputElement[]
  expect(discount.value).toBe('0')
  expect(min.value).toBe('50,00')
  expect(saveButton(el).disabled).toBe(true)
  await type(discount, '15')
  expect(saveButton(el).disabled).toBe(false)
})

it('grava desconto e piso em centavos; piso vazio vai como nulo', async () => {
  setPromiseLimits.mockResolvedValue({ ok: true })
  const el = mount(true, 5000)
  const [discount, min] = [...el.querySelectorAll('input')] as HTMLInputElement[]
  await type(discount, '15')
  await type(min, '49,90')
  await act(async () => saveButton(el).click())
  expect(setPromiseLimits).toHaveBeenCalledWith('org-1', 15, 4990)
  await type(min, '')
  await act(async () => saveButton(el).click())
  expect(setPromiseLimits).toHaveBeenLastCalledWith('org-1', 15, null)
})

it('desconto acima de 100 ou preço ilegível: o botão fica desligado', async () => {
  const el = mount(true)
  const [discount, min] = [...el.querySelectorAll('input')] as HTMLInputElement[]
  await type(discount, '101')
  expect(saveButton(el).disabled).toBe(true)
  await type(discount, '10')
  await type(min, 'abc')
  expect(saveButton(el).disabled).toBe(true)
  expect(setPromiseLimits).not.toHaveBeenCalled()
})

it('quem não é administrador vê os campos travados e sem botão', () => {
  const el = mount(false)
  expect([...el.querySelectorAll('input')].every((i) => i.disabled)).toBe(true)
  expect(saveButton(el)).toBeUndefined()
})

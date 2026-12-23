// @vitest-environment jsdom
// 2.4n PR C: o aviso mora no `body`, fora do painel e da janela. Clicar nele não pode contar como
// "clique fora" (que fecharia e perderia o que foi digitado); clique no fundo continua fechando.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

/** O Radix só começa a ouvir o clique de fora no próximo ciclo. */
const tick = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

function outside() {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<ol data-sonner-toaster><li><button id="toast">×</button></li></ol><div id="backdrop"></div>',
  )
  return {
    toast: document.getElementById('toast')!,
    backdrop: document.getElementById('backdrop')!,
  }
}

/** Gesto inteiro: o Radix pode decidir no `pointerdown` ou só no `click`. */
function press(el: HTMLElement) {
  fireEvent.pointerDown(el)
  fireEvent.pointerUp(el)
  fireEvent.click(el)
}

const cases = [
  ['painel', Sheet, SheetContent, SheetTitle],
  ['janela', Dialog, DialogContent, DialogTitle],
] as const

describe.each(cases)('clique no aviso com %s aberto', (_, Root, Content, Title) => {
  it('não fecha; o clique fora continua fechando e avisando quem usa', async () => {
    const onOpenChange = vi.fn()
    const onInteractOutside = vi.fn()
    render(
      <Root open onOpenChange={onOpenChange}>
        <Content aria-describedby={undefined} onInteractOutside={onInteractOutside}>
          <Title>t</Title>
        </Content>
      </Root>,
    )
    await tick()
    const { toast, backdrop } = outside()
    press(toast)
    fireEvent.focusIn(toast)
    expect(onOpenChange).not.toHaveBeenCalled()
    press(backdrop)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onInteractOutside).toHaveBeenCalled()
  })
})

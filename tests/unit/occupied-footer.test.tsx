// @vitest-environment jsdom
// 2.4n PR C (ORDENS 52): o aviso no canto sobe acima do rodapé de quem ocupa a parte de baixo da
// tela. A variável `--footer-occupied` vale o MAIOR rodapé presente e some quando não há nenhum.
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useOccupiedFooter } from '@/hooks/useOccupiedFooter'

const observers = new Map<Element, () => void>()

class FakeResizeObserver {
  private seen: Element[] = []
  constructor(private readonly callback: () => void) {}
  observe(el: Element) {
    this.seen.push(el)
    observers.set(el, this.callback)
  }
  disconnect() {
    for (const el of this.seen) observers.delete(el)
  }
}

const occupied = () => document.documentElement.style.getPropertyValue('--footer-occupied')

function Footer({ height }: { height: number }) {
  const ref = useOccupiedFooter()
  return <div ref={ref} data-height={height} />
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return Number(this.dataset.height ?? 0)
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('altura ocupada no rodapé', () => {
  it('um rodapé registra a altura dele', () => {
    render(<Footer height={72} />)
    expect(occupied()).toBe('72px')
  })

  it('com dois vale o maior; ao desmontar o maior volta ao menor; sem nenhum, a variável some', () => {
    const view = render(
      <>
        <Footer key="small" height={60} />
        <Footer key="big" height={120} />
      </>,
    )
    expect(occupied()).toBe('120px')
    view.rerender(<>{[<Footer key="small" height={60} />]}</>)
    expect(occupied()).toBe('60px')
    view.rerender(<></>)
    expect(occupied()).toBe('')
    expect(observers.size).toBe(0)
  })

  it('a altura que muda se atualiza (rodapé que quebra em duas linhas)', () => {
    const view = render(<Footer height={72} />)
    const el = view.container.firstElementChild as HTMLElement
    el.dataset.height = '130'
    observers.get(el)!()
    expect(occupied()).toBe('130px')
  })

  it('abrir e fechar várias vezes não deixa altura velha', () => {
    for (let i = 0; i < 3; i++) render(<Footer height={90} />).unmount()
    expect(occupied()).toBe('')
  })

  it('sem ResizeObserver mede uma vez e não quebra', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const view = render(<Footer height={48} />)
    expect(occupied()).toBe('48px')
    view.unmount()
    expect(occupied()).toBe('')
  })
})

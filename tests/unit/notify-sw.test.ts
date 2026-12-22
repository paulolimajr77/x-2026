// 2.4n: o arquivo do aviso do navegador: só mostra e abre; sem `push`, sem `fetch`, só o próprio site.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync('public/notify-sw.js', 'utf8')

function load(
  clients: {
    focused?: boolean
    visibilityState?: string
    navigate?: () => Promise<void>
    focus?: () => Promise<void>
    postMessage?: (m: unknown) => void
  }[],
) {
  const listeners: Record<string, (event: unknown) => void> = {}
  const openWindow = vi.fn()
  const self = {
    location: { origin: 'https://app.clinica.pt' },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(), matchAll: async () => clients, openWindow },
    addEventListener: (name: string, fn: (event: unknown) => void) => (listeners[name] = fn),
  }
  runInNewContext(source, { self, URL, Promise })
  return { listeners, openWindow }
}
const click = async (listeners: Record<string, (event: unknown) => void>, href: unknown) => {
  const waits: Promise<unknown>[] = []
  listeners.notificationclick!({
    notification: { close: vi.fn(), data: { href } },
    waitUntil: (p: Promise<unknown>) => waits.push(p),
  })
  await Promise.all(waits)
}

describe('public/notify-sw.js', () => {
  it('só escuta o que usa: instalar, ativar e clicar (sem push e sem fetch)', () => {
    const { listeners } = load([])
    expect(Object.keys(listeners).sort()).toEqual(['activate', 'install', 'notificationclick'])
  })
  it('o clique leva a janela do app à conversa', async () => {
    const navigate = vi.fn().mockResolvedValue(undefined)
    const { listeners } = load([{ focused: true, focus: async () => undefined, navigate }])
    await click(listeners, 'https://app.clinica.pt/conversas/abc')
    expect(navigate).toHaveBeenCalledWith('https://app.clinica.pt/conversas/abc')
  })
  it('endereço de OUTRO site nunca é aberto: cai na caixa de entrada', async () => {
    const navigate = vi.fn().mockResolvedValue(undefined)
    const { listeners } = load([{ focused: true, focus: async () => undefined, navigate }])
    await click(listeners, 'https://malvado.example/phishing')
    expect(navigate).toHaveBeenCalledWith('https://app.clinica.pt/conversas')
  })
  it('janela que o worker não controla: a página navega sozinha (notify-open)', async () => {
    const postMessage = vi.fn()
    const { listeners } = load([
      {
        focus: async () => undefined,
        navigate: async () => Promise.reject(new Error('x')),
        postMessage,
      },
    ])
    await click(listeners, 'https://app.clinica.pt/conversas/abc')
    expect(postMessage).toHaveBeenCalledWith({
      type: 'notify-open',
      href: 'https://app.clinica.pt/conversas/abc',
    })
  })
  it('sem janela aberta, abre uma', async () => {
    const { listeners, openWindow } = load([])
    await click(listeners, 'https://app.clinica.pt/conversas/abc')
    expect(openWindow).toHaveBeenCalledWith('https://app.clinica.pt/conversas/abc')
  })
})

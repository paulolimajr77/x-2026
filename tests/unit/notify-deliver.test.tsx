// @vitest-environment jsdom
// 2.4n: a entrega do aviso: na tela (uma por conversa), som e aviso do navegador só com permissão e
// aba sem foco, com o conteúdo fora do app pela opção da clínica.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ toast: vi.fn(), play: vi.fn(), playCustom: vi.fn() }))
vi.mock('sonner', () => ({ toast: mock.toast }))
vi.mock('@/lib/notifications/sounds', () => ({
  playSound: mock.play,
  playCustomSound: mock.playCustom,
}))

import { deliverNotice, type DeliverInput } from '@/lib/notifications/deliver'

const INPUT: DeliverInput = {
  kind: 'message_inbound',
  conversationId: 'c1',
  title: 'Maria Santos',
  body: 'Tenho uma dúvida sobre a consulta',
  actionLabel: 'Abrir conversa',
  neutral: { title: 'Nova mensagem', body: '' },
  lockScreen: 'hidden',
  channelName: 'Recepção',
  colored: true,
  prefs: { screen: true, browser: true, sound: true },
  soundUrl: null,
}
const show = vi.fn().mockResolvedValue(undefined)
let focused = false

beforeEach(() => {
  vi.clearAllMocks()
  focused = false
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (focused ? 'visible' : 'hidden'),
  })
  vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'granted' }))
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      controller: {},
      register: vi.fn().mockResolvedValue({}),
      ready: Promise.resolve({ showNotification: show }),
    },
  })
  window.localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

const shown = async () => {
  await new Promise((r) => setTimeout(r, 0))
  return show.mock.calls[0] as [string, NotificationOptions] | undefined
}

describe('deliverNotice', () => {
  it('na tela: um aviso por conversa (o mais novo substitui), 4 s, com o botão e o som do tipo', () => {
    deliverNotice(INPUT)
    expect(mock.toast).toHaveBeenCalledWith(
      'Maria Santos',
      expect.objectContaining({
        id: 'message_inbound:c1',
        duration: 4000,
        description: INPUT.body,
        action: expect.objectContaining({ label: 'Abrir conversa' }),
      }),
    )
    expect(mock.play).toHaveBeenCalledWith('message')
  })
  it('pedido de pessoa e transferência tocam o som de atenção', () => {
    deliverNotice({ ...INPUT, kind: 'handoff' })
    deliverNotice({ ...INPUT, kind: 'conversation_assigned' })
    expect(mock.play).toHaveBeenNthCalledWith(1, 'attention')
    expect(mock.play).toHaveBeenNthCalledWith(2, 'attention')
  })
  it('sem cor da clínica a faixa vira a neutra, mas o ícone fica', () => {
    deliverNotice({ ...INPUT, colored: false })
    const options = mock.toast.mock.calls[0]![1] as { icon: unknown; style: { borderLeft: string } }
    expect(options.style.borderLeft).toContain('var(--border)')
    expect(options.icon).toBeTruthy()
  })
  it('navegador: aba sem foco e com permissão avisa, SEM nome nem texto no padrão', async () => {
    deliverNotice(INPUT)
    const call = await shown()
    expect(call?.[0]).toBe('Nova mensagem')
    expect(call?.[1].body).toBe('')
    expect(call?.[1].tag).toBe('msg:c1')
    expect(call?.[1].data).toEqual({ href: `${window.location.origin}/conversas/c1` })
  })
  it('navegador: a opção "nome e texto" mostra os dois; "só o nome" mostra o nome', async () => {
    deliverNotice({ ...INPUT, lockScreen: 'name_and_text' })
    expect(await shown()).toEqual([
      'Maria Santos',
      expect.objectContaining({ body: 'Tenho uma dúvida sobre a consulta' }),
    ])
    show.mockClear()
    deliverNotice({ ...INPUT, lockScreen: 'name' })
    expect((await shown())?.[1].body).toBe('')
  })
  it('navegador: a aba em foco, a permissão negada ou o aparelho desligado não avisam', async () => {
    focused = true
    deliverNotice(INPUT)
    expect(await shown()).toBeUndefined()
    focused = false
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'denied' }))
    deliverNotice(INPUT)
    expect(await shown()).toBeUndefined()
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'granted' }))
    window.localStorage.setItem('alerts.enabled', '0')
    deliverNotice(INPUT)
    expect(await shown()).toBeUndefined()
  })
  it('só o nome: o pedido de pessoa mantém o título e leva o nome do paciente no corpo', async () => {
    deliverNotice({
      ...INPUT,
      kind: 'handoff',
      title: 'Aguarda uma pessoa',
      body: 'Maria Santos',
      lockScreen: 'name',
    })
    expect(await shown()).toEqual([
      'Aguarda uma pessoa',
      expect.objectContaining({ body: 'Maria Santos' }),
    ])
    show.mockClear()
    deliverNotice({
      ...INPUT,
      kind: 'conversation_assigned',
      title: 'Conversa atribuída a você',
      body: 'Maria Santos',
      lockScreen: 'name',
    })
    expect(await shown()).toEqual([
      'Conversa atribuída a você',
      expect.objectContaining({ body: 'Maria Santos' }),
    ])
  })
  it('padrão oculto: o pedido de pessoa também sai sem nome nem texto', async () => {
    deliverNotice({ ...INPUT, kind: 'handoff', title: 'Aguarda uma pessoa', body: 'Maria Santos' })
    expect(await shown()).toEqual(['Nova mensagem', expect.objectContaining({ body: '' })])
  })
})

describe('preferências deste aparelho', () => {
  it('"Na tela" desligada: sem aviso no canto, mas o som e o navegador seguem a própria opção', async () => {
    deliverNotice({ ...INPUT, prefs: { screen: false, browser: true, sound: true } })
    expect(mock.toast).not.toHaveBeenCalled()
    expect(mock.play).toHaveBeenCalledWith('message')
    expect(await shown()).toBeDefined()
  })
  it('"Som" desligado: o aviso aparece em silêncio', () => {
    deliverNotice({ ...INPUT, prefs: { screen: true, browser: true, sound: false } })
    expect(mock.toast).toHaveBeenCalled()
    expect(mock.play).not.toHaveBeenCalled()
    expect(mock.playCustom).not.toHaveBeenCalled()
  })
  it('"No navegador" desligado: nada sai fora do app', async () => {
    deliverNotice({ ...INPUT, prefs: { screen: true, browser: false, sound: true } })
    expect(mock.toast).toHaveBeenCalled()
    expect(await shown()).toBeUndefined()
  })
  it('o som próprio da clínica toca só no pedido de pessoa, com o do produto de reserva', () => {
    const soundUrl = '/api/v1/settings/sounds/handoff?v=x'
    deliverNotice({ ...INPUT, kind: 'handoff', soundUrl })
    expect(mock.playCustom).toHaveBeenCalledWith(soundUrl, 'attention')
    expect(mock.play).not.toHaveBeenCalled()
    deliverNotice({ ...INPUT, kind: 'message_inbound', soundUrl })
    deliverNotice({ ...INPUT, kind: 'conversation_assigned', soundUrl })
    expect(mock.playCustom).toHaveBeenCalledTimes(1)
    expect(mock.play).toHaveBeenCalledTimes(2)
  })
  it('som próprio desligado neste aparelho: nem o próprio nem o do produto', () => {
    deliverNotice({
      ...INPUT,
      kind: 'handoff',
      soundUrl: '/x',
      prefs: { screen: true, browser: true, sound: false },
    })
    expect(mock.playCustom).not.toHaveBeenCalled()
    expect(mock.play).not.toHaveBeenCalled()
  })
})

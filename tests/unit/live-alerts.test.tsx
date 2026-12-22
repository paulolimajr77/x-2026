// @vitest-environment jsdom
// 2.4n: os avisos ao vivo (mensagem nova, pedido de pessoa, transferência) e o número do menu.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  onChange: {} as Record<string, (payload: unknown) => void>,
  fetchNotice: vi.fn(),
  fetchBadge: vi.fn(),
  deliver: vi.fn(),
  open: { id: null as string | null },
}))
vi.mock('next-intl', () => ({
  useTranslations: () =>
    Object.assign(
      (key: string, values?: Record<string, unknown>) =>
        values ? `${key}:${JSON.stringify(values)}` : key,
      {
        has: () => true,
      },
    ),
}))
vi.mock('@/hooks/realtime/useRealtimeChannel', () => ({
  useRealtimeChannel: ({ name, onChange }: { name: string; onChange: (p: unknown) => void }) => {
    mock.onChange[name.split('-')[0] + '-' + name.split('-')[1]] = onChange
    return { status: 'subscribed', lastDelivery: { current: null } }
  },
}))
vi.mock('@/hooks/realtime/useSafetyRefetch', () => ({
  useSafetyRefetch: () => ({ divergences: 0 }),
}))
vi.mock('@/lib/notifications/notice', () => ({
  fetchNotice: mock.fetchNotice,
  fetchBadge: mock.fetchBadge,
}))
vi.mock('@/lib/notifications/deliver', () => ({ deliverNotice: mock.deliver }))
vi.mock('@/hooks/notifications/OpenConversationContext', () => ({
  getOpenConversationId: () => mock.open.id,
}))

import { useConversationAlerts } from '@/hooks/notifications/useConversationAlerts'
import { useInboundAlerts } from '@/hooks/notifications/useInboundAlerts'
import { useLiveBadge } from '@/hooks/notifications/useLiveBadge'
import { NavBadge } from '@/components/layout/Sidebar'
import * as live from '@/components/layout/LiveAlerts'

const NOTICE = {
  notify: true,
  me: 'eu',
  title: 'Maria',
  content: 'Olá',
  kind: null,
  channel: 'whatsapp',
  color: true,
  lockScreen: 'hidden',
  assignedBy: 'colega',
  assignedAt: '2026-12-22T09:59:30Z',
  handoffAt: '2026-12-22T09:59:30Z',
  now: '2026-12-22T10:00:00Z',
}
const message = (id: string, conversation = 'c1', over: Record<string, unknown> = {}) => ({
  eventType: 'INSERT',
  table: 'messages',
  new: {
    id,
    conversation_id: conversation,
    direction: 'in',
    status: 'received',
    created_at: '2026-12-22T10:00:00Z',
    ...over,
  },
})
const settle = () => act(async () => void (await Promise.resolve()))

beforeEach(() => {
  vi.clearAllMocks()
  mock.open.id = null
  mock.fetchNotice.mockResolvedValue(NOTICE)
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
})
afterEach(cleanup)

describe('useInboundAlerts', () => {
  const run = () => {
    renderHook(() => useInboundAlerts('org'))
    return mock.onChange['alerts-messages']!
  }
  it('mensagem do paciente: pergunta ao servidor com a hora dela e avisa', async () => {
    const send = run()
    send(message('m1'))
    await settle()
    expect(mock.fetchNotice).toHaveBeenCalledWith('org', 'c1', '2026-12-22T10:00:00Z')
    expect(mock.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'message_inbound',
        conversationId: 'c1',
        title: 'Maria',
        body: 'Olá',
      }),
    )
  })
  it('o mesmo evento duas vezes avisa uma só', async () => {
    const send = run()
    send(message('m1'))
    await settle()
    send(message('m1'))
    await settle()
    expect(mock.deliver).toHaveBeenCalledTimes(1)
  })
  it('saída, rascunho e atualização não avisam', async () => {
    const send = run()
    send(message('m2', 'c1', { direction: 'out' }))
    send(message('m3', 'c1', { status: 'draft' }))
    send({ ...message('m4'), eventType: 'UPDATE' })
    send({ type: 'resubscribed' })
    await settle()
    expect(mock.fetchNotice).not.toHaveBeenCalled()
  })
  it('o servidor diz que esta pessoa não recebe: cala', async () => {
    mock.fetchNotice.mockResolvedValue({ ...NOTICE, notify: false })
    run()('x')
    mock.onChange['alerts-messages']!(message('m5'))
    await settle()
    expect(mock.deliver).not.toHaveBeenCalled()
  })
  it('resposta definitiva (outra clínica, sem permissão, conversa sumiu): cala, não avisa neutro', async () => {
    mock.fetchNotice.mockResolvedValue('skip')
    run()(message('m5b'))
    await settle()
    expect(mock.deliver).not.toHaveBeenCalled()
  })
  it('rota fora do ar: avisa com texto neutro, sem nome nem texto', async () => {
    mock.fetchNotice.mockResolvedValue(null)
    run()(message('m6'))
    await settle()
    expect(mock.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'newMessage',
        body: '',
        lockScreen: 'hidden',
        colored: false,
      }),
    )
  })
  it('a conversa aberta com a aba em foco não avisa', async () => {
    mock.open.id = 'c1'
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    run()(message('m7'))
    await settle()
    expect(mock.fetchNotice).not.toHaveBeenCalled()
  })
  it('300 mensagens da mesma conversa: uma pergunta; de 300 conversas: no máximo 5 por segundo', async () => {
    mock.fetchNotice.mockReturnValue(new Promise(() => undefined))
    const send = run()
    for (let i = 0; i < 300; i++) send(message(`s${i}`, 'mesma'))
    expect(mock.fetchNotice).toHaveBeenCalledTimes(1)
    mock.fetchNotice.mockClear()
    for (let i = 0; i < 300; i++) send(message(`t${i}`, `conversa-${i}`))
    expect(mock.fetchNotice.mock.calls.length).toBeLessThanOrEqual(5)
  })
})

describe('useConversationAlerts', () => {
  const handler = () => renderHook(() => useConversationAlerts('org')).result.current
  const update = (over: Record<string, unknown>) => ({
    eventType: 'UPDATE',
    new: { id: 'c1', handoff_at: null, assigned_user_id: null, ...over },
  })

  it('pedido de pessoa novo avisa "Aguarda uma pessoa"; repetido não', async () => {
    const on = handler()
    on(update({ handoff_at: '2026-12-22T09:59:30Z' }))
    await settle()
    expect(mock.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'handoff', title: 'waitingPerson', body: 'Maria' }),
    )
    on(update({ handoff_at: '2026-12-22T09:59:30Z' }))
    await settle()
    expect(mock.deliver).toHaveBeenCalledTimes(1)
  })
  it('o servidor cala (não é comigo) ou o carimbo é velho: não avisa', async () => {
    mock.fetchNotice.mockResolvedValueOnce({ ...NOTICE, notify: false })
    handler()(update({ handoff_at: '2026-12-22T09:59:30Z' }))
    await settle()
    mock.fetchNotice.mockResolvedValueOnce({ ...NOTICE, handoffAt: '2026-12-22T09:00:00Z' })
    handler()(update({ id: 'c2', handoff_at: '2026-12-22T09:00:00Z' }))
    await settle()
    expect(mock.deliver).not.toHaveBeenCalled()
  })
  it('pedido de pessoa de conversa que já tem responsável não avisa', async () => {
    handler()(update({ handoff_at: '2026-12-22T09:59:30Z', assigned_user_id: 'colega' }))
    await settle()
    expect(mock.deliver).not.toHaveBeenCalled()
  })
  it('passada a mim por outra pessoa: "Conversa atribuída a você"', async () => {
    handler()(update({ assigned_user_id: 'eu' }))
    await settle()
    expect(mock.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'conversation_assigned', title: 'assignedToYou' }),
    )
  })
  it('assumir eu mesmo, passar a outro ou carimbo velho: não avisa', async () => {
    mock.fetchNotice.mockResolvedValueOnce({ ...NOTICE, assignedBy: 'eu' })
    handler()(update({ assigned_user_id: 'eu' }))
    await settle()
    mock.fetchNotice.mockResolvedValueOnce(NOTICE)
    handler()(update({ id: 'c2', assigned_user_id: 'colega' }))
    await settle()
    mock.fetchNotice.mockResolvedValueOnce({ ...NOTICE, assignedAt: '2026-12-22T09:30:00Z' })
    handler()(update({ id: 'c3', assigned_user_id: 'eu' }))
    await settle()
    expect(mock.deliver).not.toHaveBeenCalled()
  })
  it('rota fora do ar: o pedido de pessoa avisa com texto neutro; a atribuição não', async () => {
    mock.fetchNotice.mockResolvedValue(null)
    const on = handler()
    on(update({ handoff_at: '2026-12-22T09:59:30Z' }))
    on(update({ id: 'c2', assigned_user_id: 'eu' }))
    await settle()
    expect(mock.deliver).toHaveBeenCalledTimes(1)
    expect(mock.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'handoff', body: '' }),
    )
  })
})

describe('useLiveBadge (o número do menu)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const mount = (initial = { unread: 3, waiting: 0 }) =>
    renderHook((p) => useLiveBadge('org', p, vi.fn()), { initialProps: initial })

  it('começa no valor do servidor e muda com o evento, depois de 1 s de espera por rajada', async () => {
    mock.fetchBadge.mockResolvedValue({ unread: 7, waiting: 1 })
    const view = mount()
    expect(view.result.current).toEqual({ unread: 3, waiting: 0 })
    for (let i = 0; i < 50; i++) mock.onChange['live-badge']!({ eventType: 'INSERT' })
    expect(mock.fetchBadge).not.toHaveBeenCalled()
    await act(async () => void (await vi.advanceTimersByTimeAsync(1100)))
    expect(mock.fetchBadge).toHaveBeenCalledTimes(1)
    expect(view.result.current).toEqual({ unread: 7, waiting: 1 })
  })
  it('perdeu a permissão (403): o número some; falha de rede: fica como está', async () => {
    const view = mount()
    mock.fetchBadge.mockResolvedValueOnce(null)
    mock.onChange['live-badge']!({})
    await act(async () => void (await vi.advanceTimersByTimeAsync(1100)))
    expect(view.result.current).toEqual({ unread: 3, waiting: 0 })
    mock.fetchBadge.mockResolvedValueOnce('forbidden')
    mock.onChange['live-badge']!({})
    await act(async () => void (await vi.advanceTimersByTimeAsync(1100)))
    expect(view.result.current).toEqual({ unread: 0, waiting: 0 })
  })
  it('a página que se refaz com outro número do servidor vale de novo', () => {
    const view = mount()
    view.rerender({ unread: 9, waiting: 2 })
    expect(view.result.current).toEqual({ unread: 9, waiting: 2 })
  })
})

describe('selo do menu', () => {
  const item = {
    key: 'conversations',
    href: '/conversas',
    label: 'Conversas',
    group: 'main' as const,
  }
  const badge = () => screen.queryByTestId('nav-badge-conversations')
  it('sem número nenhum, sem selo', () => {
    render(<NavBadge item={item} />)
    expect(badge()).toBeNull()
  })
  it('o valor do servidor, e "99+" acima de 99', () => {
    render(<NavBadge item={{ ...item, badge: 1000 }} />)
    expect(badge()?.textContent).toBe('99+')
    expect(badge()?.getAttribute('aria-label')).toContain('"unread":1000')
  })
  it('com gente à espera de uma pessoa: cor de alerta e texto com os dois números', () => {
    render(<NavBadge item={{ ...item, badge: 11, waiting: 2 }} />)
    expect(badge()?.getAttribute('data-waiting')).toBe('true')
    expect(badge()?.className).toContain('bg-danger')
    expect(badge()?.getAttribute('aria-label')).toBe('badgeWaiting:{"unread":11,"waiting":2}')
  })
  it('o número ao vivo vence o do servidor, só em Conversas', () => {
    vi.spyOn(live, 'useLiveConversationsBadge').mockReturnValue({ unread: 4, waiting: 0 })
    render(<NavBadge item={{ ...item, badge: 11 }} />)
    expect(badge()?.textContent).toBe('4')
    cleanup()
    render(<NavBadge item={{ ...item, key: 'patients', badge: 11 }} />)
    expect(screen.getByTestId('nav-badge-patients').textContent).toBe('11')
  })
})

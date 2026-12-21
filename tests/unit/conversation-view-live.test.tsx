// @vitest-environment jsdom
// O fio aberto contra o servidor: a releitura cobre tudo o que a tela mostra, não deixa aviso preso
// e a página antiga do servidor não desfaz o que o canal já trouxe.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InboxRow, ThreadMessage } from '@/lib/inbox/types'

const mock = vi.hoisted(() => ({
  older: vi.fn(),
  refresh: vi.fn(),
  handlers: null as unknown as {
    apply: (event: unknown) => boolean
    reread: () => Promise<{ changed: boolean; failed: boolean }>
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mock.refresh }) }))
vi.mock('next-intl', () => ({
  useLocale: () => 'pt-PT',
  useTranslations: () => Object.assign((key: string) => key, { has: () => true }),
}))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org' }))
vi.mock('@/components/layout/SidePanel', () => ({ SidePanel: () => null }))
vi.mock('@/components/inbox/Composer', () => ({ Composer: () => null }))
vi.mock('@/lib/inbox/actions', () => ({
  loadOlderMessages: mock.older,
  markConversationRead: vi.fn().mockResolvedValue({ ok: true }),
  retryMessage: vi.fn(),
}))
vi.mock('@/hooks/inbox/useMessagesRealtime', () => ({
  useMessagesRealtime: (_id: string, handlers: typeof mock.handlers) => {
    mock.handlers = handlers
    return { status: 'subscribed', divergences: 0, reload: vi.fn() }
  },
}))

vi.mock('@/hooks/inbox/useConversationRowRealtime', () => ({
  useConversationRowRealtime: vi.fn(),
}))
vi.mock('@/components/inbox/ConversationHeader', () => ({ ConversationHeader: () => null }))

import { ConversationView } from '@/components/inbox/ConversationView'

const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, n)).toISOString()
const message = (n: number, status = 'sent'): ThreadMessage => ({
  id: `m${n}`,
  direction: 'out',
  author_kind: 'user',
  author_name: 'Ana',
  message_text: `texto ${n}`,
  media_kind: 'none',
  transcript: '',
  citations: null,
  status,
  error_code: '',
  created_at: at(n),
  event_kind: '',
  event_detail: null,
  target_name: '',
})

// Como `inbox_thread`: as mais novas primeiro, 50 por página, só antes do cursor.
let server: ThreadMessage[] = []
beforeEach(() => {
  mock.older.mockReset().mockImplementation(async (_org, _id, before: string | null) => ({
    ok: true,
    messages: server
      .filter((m) => !before || m.created_at < before)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 50),
  }))
})
afterEach(cleanup)

const view = (messages: ThreadMessage[], ai = false) => (
  <ConversationView
    row={{ id: 'c1', shown_name: 'Rui', channel_name: 'Recepção', unread_count: 0 } as InboxRow}
    messages={messages}
    timezone="Europe/Lisbon"
    canReply={false}
    ai={ai}
    me="u0"
    assignees={[]}
    side={null}
  />
)
const bubble = (n: number) => screen.getByText(`texto ${n}`).closest('li')!.textContent

it('com 50 na tela e uma nova, a mais antiga também é relida', async () => {
  const shown = Array.from({ length: 50 }, (_, i) => message(i + 1, i === 0 ? 'queued' : 'sent'))
  render(view(shown))
  server = [message(1), ...shown.slice(1), message(51)]
  await act(() => mock.handlers.reread())
  expect(bubble(1)).toContain('status.sent')
  expect(screen.getByText('texto 51')).toBeDefined()
})

it('releitura que falha não deixa aviso preso na conversa', async () => {
  render(view([message(1)]))
  server = [message(1)]
  mock.older.mockResolvedValueOnce({ ok: false, error: 'generic' })
  await act(() => mock.handlers.reread())
  await act(() => mock.handlers.reread())
  expect(screen.queryByRole('alert')).toBeNull()
})

it('página do servidor mais velha que o evento não volta o estado', async () => {
  const { rerender } = render(view([message(1, 'queued')]))
  act(() => {
    mock.handlers.apply({
      kind: 'update',
      row: { id: 'm1', created_at: at(1), status: 'sent' },
      at: at(9),
    })
  })
  rerender(view([message(1, 'queued')]))
  expect(bubble(1)).toContain('status.sent')
})

// Linha de evento como `inbox_thread` a devolve: sem direção, autor, texto nem estado.
const event = (n: number, event_kind: string, target_name: string | null = null) =>
  ({
    id: `e${n}`,
    created_at: at(n),
    event_kind,
    author_name: 'Rita',
    target_name,
    direction: null,
    author_kind: null,
    message_text: null,
    media_kind: null,
    status: null,
  }) as unknown as ThreadMessage
const lines = () => screen.getAllByRole('listitem').map((li) => li.textContent ?? '')

it('evento entra no lugar pela hora, numa linha própria e sem bolha vazia', () => {
  render(view([message(3), event(2, 'claimed'), message(1)], true))
  // O dia, a mensagem, o evento e a outra mensagem.
  const [, first, middle, last] = lines()
  expect(first).toContain('texto 1')
  expect(middle).toBe('events.claimed.by')
  expect(last).toContain('texto 3')
  expect(screen.getAllByTestId('thread-event')).toHaveLength(1)
  expect(lines()).toHaveLength(4)
})

it('pausa com responsável diz que ficou com a conversa', () => {
  render(view([event(1, 'ai_paused', 'Rita')], true))
  expect(screen.getByTestId('thread-event').textContent).toBe('events.ai_paused_claim.by')
})

it('sem o módulo os eventos da IA não aparecem; os da equipe sim', () => {
  render(view([event(1, 'ai_paused'), event(2, 'ai_resumed'), event(3, 'closed')], false))
  expect(screen.getAllByTestId('thread-event').map((e) => e.textContent)).toEqual([
    'events.closed.by',
  ])
})

it('releitura que traz novidade relê também o cabeçalho', async () => {
  mock.refresh.mockClear()
  render(view([message(1)]))
  server = [message(1)]
  await act(() => mock.handlers.reread())
  await new Promise((done) => setTimeout(done, 1700))
  expect(mock.refresh).not.toHaveBeenCalled()
  server = [message(1), event(2, 'claimed')]
  await act(() => mock.handlers.reread())
  await vi.waitFor(() => expect(mock.refresh).toHaveBeenCalled(), { timeout: 3000 })
})

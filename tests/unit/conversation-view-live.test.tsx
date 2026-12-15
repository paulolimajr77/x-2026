// @vitest-environment jsdom
// O fio aberto contra o servidor: a releitura cobre tudo o que a tela mostra, não deixa aviso preso
// e a página antiga do servidor não desfaz o que o canal já trouxe.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InboxRow, ThreadMessage } from '@/lib/inbox/types'

const mock = vi.hoisted(() => ({
  older: vi.fn(),
  handlers: null as unknown as {
    apply: (event: unknown) => boolean
    reread: () => Promise<{ changed: boolean; failed: boolean }>
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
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
  status,
  error_code: '',
  created_at: at(n),
  event_kind: '',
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

const view = (messages: ThreadMessage[]) => (
  <ConversationView
    row={{ id: 'c1', shown_name: 'Rui', channel_name: 'Recepção', unread_count: 0 } as InboxRow}
    messages={messages}
    timezone="Europe/Lisbon"
    canReply={false}
    ai={false}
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

// Porte do Deskcomm (lib/inbox/atualizacao-da-lista): o UPDATE de uma conversa entra na linha que já
// está na tela; o que o cliente não sabe julgar vira releitura.
import { describe, expect, it } from 'vitest'
import { applyConversationEvent, rowCommandChanged } from '@/lib/inbox/realtime-list'
import type { InboxQuery, InboxRow } from '@/lib/inbox/types'

const LAST = '2026-12-14T10:00:00.123456+00:00'
const ALL: InboxQuery = { filter: 'all', channelId: null, search: '' }
const line = {
  id: 'c1',
  channel_id: 'ch1',
  shown_name: 'Maria Santos',
  assignee_id: null,
  assignee_name: null,
  subject_patient_id: null,
  last_message_at: LAST,
  unread_count: 3,
  status: 'open',
  ai_paused: false,
  ai_paused_until: null,
  ai_paused_indefinitely: false,
  handoff_at: null,
} as unknown as InboxRow

const conversation = {
  id: 'c1',
  channel_id: 'ch1',
  assigned_user_id: null,
  subject_patient_id: null,
  last_message_at: LAST,
  created_at: LAST,
  unread_count: 3,
  status: 'open',
  ai_paused_indefinitely: false,
  ai_paused_until: null,
  handoff_at: null,
}
const update = (over: Record<string, unknown> = {}) => ({
  eventType: 'UPDATE',
  table: 'conversations',
  new: { ...conversation, ...over },
})

describe('evento na lista', () => {
  it('lida e encerrada entram no lugar, sem perder o que é do servidor', () => {
    const rows = applyConversationEvent([line], ALL, update({ unread_count: 0, status: 'closed' }))
    expect(rows).toEqual([{ ...line, unread_count: 0, status: 'closed' }])
  })

  it.each([
    ['pausa sem prazo', { ai_paused_indefinitely: true }],
    ['pausa com prazo', { ai_paused_until: '2999-01-01T00:00:00+00:00' }],
    ['pausa que acaba', { ai_paused_until: '2000-01-01T00:00:00+00:00' }],
    ['pediu uma pessoa', { handoff_at: '2026-12-14T09:00:00+00:00' }],
    ['contato marcado como interno', { internal_changed_at: '2026-12-15T10:00:00+00:00' }],
  ])('pausa da IA muda o que o servidor deriva: %s relê', (_, over) => {
    expect(applyConversationEvent([line], ALL, update(over))).toBeNull()
  })

  it('pedido de pessoa que sai (devolvida) relê; o que já está na linha não', () => {
    const asked = { ...line, handoff_at: '2026-12-14T09:00:00+00:00' } as InboxRow
    expect(applyConversationEvent([asked], ALL, update({ handoff_at: null }))).toBeNull()
    // Mesma hora escrita de outro jeito: não é mudança.
    expect(
      applyConversationEvent([asked], ALL, update({ handoff_at: '2026-12-14T09:00:00Z' })),
    ).not.toBeNull()
  })

  it('pausa já na linha não pede releitura por outra mudança', () => {
    const paused = {
      ...line,
      ai_paused: true,
      ai_paused_until: '2999-01-01T00:00:00+00:00',
    } as InboxRow
    expect(
      applyConversationEvent(
        [paused],
        ALL,
        update({ ai_paused_until: '2999-01-01T00:00:00Z', unread_count: 0 }),
      ),
    ).toEqual([{ ...paused, unread_count: 0 }])
  })

  it.each(['waiting_human', 'ai_paused'] as const)(
    'no filtro %s qualquer mudança relê (a linha pode sair)',
    (filter) => {
      expect(applyConversationEvent([line], { ...ALL, filter }, update())).toBeNull()
    },
  )

  it('conversa sem mensagem usa a criação como hora da linha', () => {
    expect(applyConversationEvent([line], ALL, update({ last_message_at: null }))).not.toBeNull()
  })

  it.each([
    ['mensagem nova (muda a ordem)', { last_message_at: '2026-12-14T10:05:00+00:00' }],
    ['troca de responsável (o nome é do servidor)', { assigned_user_id: 'u1' }],
    ['troca de "para quem é" (o nome da linha muda)', { subject_patient_id: 'p1' }],
    ['outro canal', { channel_id: 'ch2' }],
    ['conversa fora da lista', { id: 'c2' }],
  ])('relê: %s', (_, over) => {
    expect(applyConversationEvent([line], ALL, update(over))).toBeNull()
  })

  it('relê com busca digitada, conversa nova, volta do canal e payload estranho', () => {
    expect(applyConversationEvent([line], { ...ALL, search: 'mar' }, update())).toBeNull()
    for (const odd of [
      { eventType: 'INSERT', table: 'conversations', new: conversation },
      { type: 'resubscribed' },
      { eventType: 'UPDATE', table: 'conversations', new: {} },
      null,
    ])
      expect(applyConversationEvent([line], ALL, odd)).toBeNull()
  })

  it('DELETE não mexe na tela nem pede releitura (chega de qualquer clínica)', () => {
    const rows = [line]
    const res = applyConversationEvent(rows, ALL, { eventType: 'DELETE', old: { id: 'c1' } })
    expect(res).toBe(rows)
  })

  it('o mesmo evento duas vezes não duplica a conversa', () => {
    const once = applyConversationEvent([line], ALL, update({ unread_count: 0 }))!
    expect(applyConversationEvent(once, ALL, update({ unread_count: 0 }))).toHaveLength(1)
  })
})

describe('conversa aberta', () => {
  const row = {
    ...line,
    ai_paused_indefinitely: false,
    ai_paused_until: null,
    handoff_at: null,
  } as unknown as InboxRow

  it('só mensagem nova ou lida não relê o cabeçalho', () => {
    expect(rowCommandChanged(row, update({ unread_count: 0, last_message_at: null }))).toBe(false)
  })

  it.each([
    { assigned_user_id: 'u1' },
    { status: 'closed' },
    { ai_paused_indefinitely: true },
    { ai_paused_until: '2999-01-01T00:00:00+00:00' },
    { handoff_at: '2026-12-14T09:00:00+00:00' },
  ])('quem cuida mudou: %o relê', (over) => {
    expect(rowCommandChanged(row, update(over))).toBe(true)
  })

  it('volta do canal relê', () => {
    expect(rowCommandChanged(row, { type: 'resubscribed' })).toBe(true)
  })
})

// Porte do Deskcomm (lib/inbox/atualizacao-da-lista): o UPDATE de uma conversa entra na linha que já
// está na tela; o que o cliente não sabe julgar vira releitura.
import { describe, expect, it } from 'vitest'
import { applyConversationEvent } from '@/lib/inbox/realtime-list'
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

  it('pausa da IA: sem fim ou no futuro vale; vencida não', () => {
    const paused = (over: Record<string, unknown>) =>
      applyConversationEvent([line], ALL, update(over))![0]!.ai_paused
    expect(paused({ ai_paused_indefinitely: true })).toBe(true)
    expect(paused({ ai_paused_until: '2999-01-01T00:00:00+00:00' })).toBe(true)
    expect(paused({ ai_paused_until: '2000-01-01T00:00:00+00:00' })).toBe(false)
  })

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

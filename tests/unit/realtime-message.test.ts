// Porte do Deskcomm (mensagem-do-realtime; tempo-real-na-conversa e inbox-fio-ordem-e-autor): o
// evento do canal entra no fio sem rede, sem repetir balão e sem estado velho por cima do novo.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { applyMessageEvent, readMessageEvent } from '@/lib/inbox/realtime-message'
import type { ThreadMessage } from '@/lib/inbox/types'

const at = (seconds: number, micro = '') =>
  `2026-12-14T10:00:${String(seconds).padStart(2, '0')}${micro}+00:00`

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  conversation_id: 'c1',
  direction: 'in',
  author_kind: 'contact',
  author_user_id: null,
  message_text: `texto ${id}`,
  media_kind: 'none',
  media_meta: null,
  status: 'received',
  error_code: null,
  created_at: at(10),
  ...over,
})
const msg = (id: string, over: Partial<ThreadMessage> = {}) =>
  ({
    id,
    direction: 'in',
    author_kind: 'contact',
    author_name: null,
    message_text: `texto ${id}`,
    media_kind: 'none',
    transcript: null,
    status: 'received',
    error_code: null,
    created_at: at(10),
    ...over,
  }) as ThreadMessage

const payload = (eventType: string, data: Record<string, unknown>, commit = at(20)) => ({
  eventType,
  table: 'messages',
  commit_timestamp: commit,
  new: eventType === 'DELETE' ? {} : data,
  old: eventType === 'DELETE' ? data : {},
})

function apply(
  thread: ThreadMessage[],
  eventType: string,
  data: Record<string, unknown>,
  c?: string,
) {
  const event = readMessageEvent(payload(eventType, data, c))
  if (!event || event.kind === 'ignore') return { thread, reload: false }
  return applyMessageEvent(thread, event)
}

describe('o que o canal manda', () => {
  it('o que não é evento de mensagem vira releitura', () => {
    for (const odd of [
      null,
      'x',
      { type: 'resubscribed' },
      { eventType: 'UPDATE', new: {} },
      payload('INSERT', { id: 'm1' }),
      { eventType: 'INSERT', table: 'conversations', new: row('m1') },
    ])
      expect(readMessageEvent(odd), JSON.stringify(odd)).toBeNull()
  })

  it('DELETE é ignorado: não remove nada nem relê', () => {
    expect(readMessageEvent(payload('DELETE', { id: 'm1' }))).toEqual({ kind: 'ignore' })
  })
})

describe('o fio', () => {
  it('a mensagem do paciente entra no fim, sem releitura', () => {
    const res = apply([msg('a')], 'INSERT', row('b', { created_at: at(11) }))
    expect(res.thread.map((m) => m.id)).toEqual(['a', 'b'])
    expect(res.thread[1]).toMatchObject({ message_text: 'texto b', author_kind: 'contact' })
    expect(res.reload).toBe(false)
  })

  it('o mesmo INSERT duas vezes não duplica o balão', () => {
    const once = apply([], 'INSERT', row('a')).thread
    const twice = apply(once, 'INSERT', row('a', { status: 'sent' }))
    expect(twice.thread).toBe(once)
  })

  it('mensagem de colega entra e pede releitura (o nome só o servidor sabe)', () => {
    const res = apply([], 'INSERT', row('a', { direction: 'out', author_kind: 'user' }))
    expect(res.thread).toHaveLength(1)
    expect(res.reload).toBe(true)
  })

  it('UPDATE mescla pelo id sem apagar o nome nem o texto que o evento não traz', () => {
    const before = [msg('a', { direction: 'out', author_name: 'Ana', status: 'queued' })]
    const res = apply(before, 'UPDATE', { id: 'a', status: 'sent', created_at: at(10) })
    expect(res.thread[0]).toMatchObject({
      status: 'sent',
      author_name: 'Ana',
      message_text: 'texto a',
    })
    expect(res.reload).toBe(false)
  })

  it('transcrição vem de media_meta; sem media_meta no evento, a que havia fica', () => {
    const withAudio = apply([], 'INSERT', row('a', { media_meta: { transcript: 'oi' } })).thread
    expect(withAudio[0]!.transcript).toBe('oi')
    const res = apply(withAudio, 'UPDATE', { id: 'a', status: 'read', created_at: at(10) })
    expect(res.thread[0]!.transcript).toBe('oi')
  })

  it('evento mais velho que o já aplicado não volta o estado', () => {
    const fresh = apply([msg('a')], 'UPDATE', row('a', { status: 'read' }), at(30)).thread
    const res = apply(fresh, 'UPDATE', row('a', { status: 'delivered' }), at(25))
    expect(res.thread[0]!.status).toBe('read')
  })

  it('UPDATE de mensagem mais antiga que a tela é ignorado sem erro', () => {
    const before = [msg('b', { created_at: at(30) })]
    const res = apply(before, 'UPDATE', row('a', { created_at: at(5), status: 'read' }))
    expect(res).toEqual({ thread: before, reload: false })
    expect(res.thread).toBe(before)
  })

  it('UPDATE de mensagem que devia estar na tela e não está entra e pede releitura', () => {
    const res = apply([msg('a')], 'UPDATE', row('b', { created_at: at(12) }))
    expect(res.thread.map((m) => m.id)).toEqual(['a', 'b'])
    expect(res.reload).toBe(true)
  })

  it('rascunho não aparece na tela', () => {
    expect(apply([], 'INSERT', row('a', { status: 'draft' })).thread).toEqual([])
    expect(apply([], 'UPDATE', row('a', { status: 'draft' })).thread).toEqual([])
  })

  it('a ordem é a do created_at, até nos microssegundos', () => {
    const later = apply([], 'INSERT', row('a', { created_at: at(10, '.000002') })).thread
    const both = apply(later, 'INSERT', row('b', { created_at: at(10, '.000001') })).thread
    expect(both.map((m) => m.id)).toEqual(['b', 'a'])
  })

  it('qualquer sequência repetida e fora de ordem: sem id repetido, ordenada, estado mais novo', () => {
    const ids = ['m0', 'm1', 'm2', 'm3']
    const events = fc.array(
      fc.record({
        type: fc.constantFrom('INSERT', 'UPDATE'),
        id: fc.constantFrom(...ids),
        version: fc.integer({ min: 0, max: 50 }),
      }),
      { maxLength: 30 },
    )
    fc.assert(
      fc.property(events, (list) => {
        // Uma mais antiga já na tela: todas as outras caem dentro do que está carregado.
        let thread: ThreadMessage[] = [msg('a0', { created_at: at(1) })]
        for (const e of list) {
          const data = row(e.id, {
            created_at: at(10 + ids.indexOf(e.id)),
            // o INSERT é sempre o primeiro estado da linha
            status: e.type === 'INSERT' ? 'queued' : `v${e.version}`,
          })
          thread = apply(thread, e.type, data, at(e.type === 'INSERT' ? 0 : e.version + 1)).thread
        }
        const shown = thread.map((m) => m.id)
        expect(new Set(shown).size).toBe(shown.length)
        expect(shown).toEqual([...shown].sort())
        for (const m of thread.slice(1)) {
          const updates = list.filter((e) => e.id === m.id && e.type === 'UPDATE')
          const newest = Math.max(...updates.map((e) => e.version))
          expect(m.status).toBe(updates.length ? `v${newest}` : 'queued')
        }
      }),
      { numRuns: 500 },
    )
  })
})

describe('mídia guardada chega pelo canal (2.1r)', () => {
  it('o UPDATE que grava o caminho troca o balão sem releitura', () => {
    const before = [msg('a', { media_kind: 'image' })]
    const r = apply(before, 'UPDATE', {
      ...row('a', { media_kind: 'image' }),
      media_storage_path: 'o/c/a.jpg',
      media_mime: 'image/jpeg',
      media_filename: 'foto.jpg',
      media_expired_at: null,
    })
    expect(r.thread[0]).toMatchObject({
      media_storage_path: 'o/c/a.jpg',
      media_mime: 'image/jpeg',
      media_filename: 'foto.jpg',
    })
  })
  it('a retenção apagar a mídia também chega', () => {
    const r = apply([msg('a', { media_storage_path: 'o/c/a.jpg' })], 'UPDATE', {
      ...row('a'),
      media_expired_at: at(30),
    })
    expect(r.thread[0].media_expired_at).toBe(at(30))
  })
})

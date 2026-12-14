// Juntar o que mudou na lista e na conversa sem perder o que já está na tela (porte do
// comportamento de lib/inbox/atualizacao-da-lista.ts do Deskcomm: atualiza no lugar, reordena
// quem recebeu mensagem, tira quem saiu do filtro).
import { describe, expect, it } from 'vitest'
import { mergeChanges, mergeThread, mediaLabelKey } from '@/lib/inbox/merge'

const row = (id: string, at: string, extra: Record<string, unknown> = {}) => ({
  id,
  last_message_at: at,
  ...extra,
})

describe('mergeChanges', () => {
  const list = [row('a', '2026-12-14T10:00:00Z'), row('b', '2026-12-14T09:00:00Z')]

  it('atualiza a linha no lugar, sem mexer nas outras', () => {
    const fresh = [row('a', '2026-12-14T10:00:00Z', { unread: 2 }), list[1]!]
    const merged = mergeChanges(list, fresh, ['a'], false)
    expect(merged.map((r) => r.id)).toEqual(['a', 'b'])
    expect(merged[0]).toMatchObject({ unread: 2 })
  })

  it('quem recebeu mensagem sobe para o topo', () => {
    const fresh = [row('b', '2026-12-14T11:00:00Z'), list[0]!]
    expect(mergeChanges(list, fresh, ['b'], false).map((r) => r.id)).toEqual(['b', 'a'])
  })

  it('conversa nova entra', () => {
    const fresh = [row('c', '2026-12-14T11:00:00Z'), ...list]
    expect(mergeChanges(list, fresh, ['c'], false).map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })

  it('mudou e sumiu da página nova: saiu do filtro, sai da lista', () => {
    expect(mergeChanges(list, [list[1]!], ['a'], false).map((r) => r.id)).toEqual(['b'])
  })

  it('páginas antigas já carregadas ficam quando a primeira página vem cheia', () => {
    const older = [...list, row('z', '2026-12-01T00:00:00Z')]
    const merged = mergeChanges(older, list, ['a'], true)
    expect(merged.map((r) => r.id)).toEqual(['a', 'b', 'z'])
  })

  it('antiga já carregada que mudou e saiu do filtro sai, mesmo com a página cheia', () => {
    const older = [...list, row('z', '2026-12-01T00:00:00Z')]
    expect(mergeChanges(older, list, ['z'], true).map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('página nova incompleta é a lista inteira: nada antigo sobra', () => {
    const older = [...list, row('z', '2026-12-01T00:00:00Z')]
    expect(mergeChanges(older, list, [], false).map((r) => r.id)).toEqual(['a', 'b'])
  })
})

describe('mergeThread', () => {
  const msg = (id: string, at: string, status = 'sent') => ({ id, created_at: at, status })

  it('junta as novas às antigas já carregadas, em ordem de tempo, com o estado novo', () => {
    const have = [msg('1', '2026-12-14T09:00:00Z'), msg('2', '2026-12-14T10:00:00Z', 'queued')]
    const fresh = [msg('3', '2026-12-14T11:00:00Z'), msg('2', '2026-12-14T10:00:00Z', 'failed')]
    const merged = mergeThread(have, fresh)
    expect(merged.map((m) => m.id)).toEqual(['1', '2', '3'])
    expect(merged[1]!.status).toBe('failed')
  })
})

describe('mediaLabelKey', () => {
  it('cada tipo de mídia tem o seu rótulo; texto não tem', () => {
    expect(mediaLabelKey('none')).toBeNull()
    expect(mediaLabelKey(null)).toBeNull()
    expect(mediaLabelKey('audio')).toBe('media.audio')
    expect(mediaLabelKey('algo-novo')).toBe('media.other')
  })
})

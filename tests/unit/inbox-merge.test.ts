// Atualizar a lista e a conversa sem perder o que já está na tela (comportamento de
// lib/inbox/atualizacao-da-lista.ts do Deskcomm: reordena quem recebeu mensagem, tira quem saiu do
// filtro, não some com o que continua nele).
import { describe, expect, it } from 'vitest'
import {
  loadPages,
  noRetryReason,
  mediaLabelKey,
  mergeNewest,
  mergeThread,
  pickFocus,
} from '@/lib/inbox/merge'

const rows = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => ({
    id: `c${from + i}`,
    last_message_at: new Date(Date.UTC(2026, 11, 14) - (from + i) * 60_000).toISOString(),
  }))

/** Lista de `total` conversas servida de 2 em 2, pela data da última já recebida. */
function server(total: number) {
  const all = rows(0, total)
  return async (before: string | null) =>
    all.filter((r) => !before || r.last_message_at < before).slice(0, 2)
}

describe('loadPages', () => {
  it('relê tantas páginas quantas a tela já tinha, para a antiga não sumir', async () => {
    const res = await loadPages(server(7), 4, 2)
    expect(res?.rows.map((r) => r.id)).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(res?.more).toBe(true)
  })

  it('para na página incompleta: não há mais', async () => {
    const res = await loadPages(server(3), 6, 2)
    expect(res?.rows).toHaveLength(3)
    expect(res?.more).toBe(false)
  })

  it('lista vazia na tela traz uma página', async () => {
    expect((await loadPages(server(5), 0, 2))?.rows).toHaveLength(2)
  })

  it('falha numa página não vira lista pela metade', async () => {
    let calls = 0
    const page = server(7)
    expect(await loadPages(async (b) => (++calls === 2 ? null : page(b)), 4, 2)).toBeNull()
  })
})

describe('pickFocus', () => {
  const people = [
    { id: 'filho', relation: 'dependent' },
    { id: 'mae', relation: 'self' },
  ]

  it('o "para quem é" visível manda; sem ele, o titular', () => {
    expect(pickFocus(people, 'filho')).toBe('filho')
    expect(pickFocus(people, null)).toBe('mae')
  })

  it('"para quem é" que a pessoa não vê não escolhe os atendimentos', () => {
    expect(pickFocus(people, 'outro-que-nao-vejo')).toBe('mae')
  })

  it('só dependentes: o primeiro; ninguém: nenhum', () => {
    expect(pickFocus([people[0]!], null)).toBe('filho')
    expect(pickFocus([], 'filho')).toBeNull()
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

describe('mergeNewest', () => {
  const msgs = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => ({
      id: `m${from + i}`,
      created_at: new Date(Date.UTC(2026, 11, 14) + (from + i) * 1000).toISOString(),
    }))

  it('página cheia sem nada em comum recomeça dela, sem buraco no meio', () => {
    expect(mergeNewest(msgs(0, 3), msgs(10, 13), 3)).toEqual({ all: msgs(10, 13), reset: true })
  })

  it('com mensagem em comum, ou página incompleta, mantém as antigas', () => {
    expect(mergeNewest(msgs(0, 3), msgs(2, 5), 3)).toEqual({ all: msgs(0, 5), reset: false })
    expect(mergeNewest(msgs(0, 3), msgs(10, 12), 3).reset).toBe(false)
    expect(mergeNewest([], msgs(0, 3), 3).reset).toBe(false)
  })
})

describe('noRetryReason', () => {
  it('parte pode ter chegado: não se oferece repetir', () => {
    for (const code of ['partial_send', 'send_interrupted', 'send_unconfirmed']) {
      expect(noRetryReason(code, 'oi')).toBe('maybeSent')
    }
    expect(noRetryReason('provider_error', 'Olá!\n \nAté já.')).toBe('maybeSent')
  })

  it('número restrito pelo WhatsApp: motivo próprio, sem repetir', () => {
    expect(noRetryReason('number_restricted', 'oi')).toBe('numberRestricted')
  })

  it('uma bolha só, ou falha antes de sair, pode repetir', () => {
    expect(noRetryReason('provider_error', 'Olá!\nAté já.')).toBeNull()
    expect(noRetryReason('provider_error', null)).toBeNull()
    expect(noRetryReason('send_failed', 'a\n\nb')).toBeNull()
  })

  it('o fio pagina pela criação da mensagem, não pela última da conversa', async () => {
    const all = [3, 2, 1].map((n) => ({ id: `m${n}`, created_at: `2026-12-14T10:0${n}:00+00:00` }))
    const cursors: (string | null)[] = []
    const res = await loadPages(
      async (before) => {
        cursors.push(before)
        return all.filter((m) => !before || m.created_at < before).slice(0, 2)
      },
      3,
      2,
      (m) => m.created_at,
    )
    expect(res?.rows.map((m) => m.id)).toEqual(['m3', 'm2', 'm1'])
    expect(cursors).toEqual([null, all[1]!.created_at])
  })
})

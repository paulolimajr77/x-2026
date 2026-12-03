import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadAppearance } from '@/lib/appearance/read'
import { DEFAULT_APPEARANCE } from '@/lib/appearance/schema'

/** Banco de mentira que só anota o que foi pedido. */
function fakeDb(answer: () => Promise<{ data: unknown; error: unknown }>) {
  const calls: { table: string; filters: [string, unknown][] }[] = []
  const db = {
    from(table: string) {
      const call = { table, filters: [] as [string, unknown][] }
      calls.push(call)
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          call.filters.push([column, value])
          return query
        },
        maybeSingle: answer,
      }
      return query
    },
  }
  return { db: db as never, calls }
}

const ROW = {
  theme: 'dark',
  accent: '#5B2A86',
  font_size: 'compact',
  border_width: 'medium',
  radius: 'square',
}

afterEach(() => vi.restoreAllMocks())

describe('leitura da aparência para a casca', () => {
  it('lê só a linha da clínica pedida', async () => {
    const { db, calls } = fakeDb(async () => ({ data: ROW, error: null }))
    expect(await loadAppearance(db, 'org-a')).toEqual(ROW)
    expect(calls).toEqual([{ table: 'clinic_appearance', filters: [['organization_id', 'org-a']] }])
  })

  it.each([
    ['erro do banco', async () => ({ data: null, error: { message: 'boom' } })],
    [
      'queda da rede',
      async (): Promise<never> => {
        throw new Error('fetch failed')
      },
    ],
  ])('%s: cai no padrão e registra, sem derrubar a área logada', async (_what, answer) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db } = fakeDb(answer)
    expect(await loadAppearance(db, 'org-a')).toEqual(DEFAULT_APPEARANCE)
    expect(log).toHaveBeenCalled()
  })

  it('sem linha ou com valor estranho: padrão', async () => {
    for (const data of [null, { ...ROW, accent: 'url(x)' }]) {
      const { db } = fakeDb(async () => ({ data, error: null }))
      expect(await loadAppearance(db, 'org-a')).toEqual(DEFAULT_APPEARANCE)
    }
  })
})

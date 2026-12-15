// readKnowledge (2.12c): a tela só mostra o "comece por aqui" quando a clínica nunca teve material;
// com tudo arquivado as abas continuam (senão não haveria como restaurar).
import { describe, expect, it } from 'vitest'
import { readKnowledge } from '@/lib/knowledge/list'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const ORG = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  locale: 'pt-PT' as const,
  timezone: 'Europe/Lisbon',
}
const row = {
  id: 'r1',
  name: 'Preços',
  kind: 'text',
  file_name: null,
  file_ext: 'md',
  file_size: 3,
  status: 'archived',
  error_code: null,
  updated_at: '2026-12-15T10:00:00Z',
}

function client(opts: { active: number; archived: unknown[] }) {
  const calls: boolean[] = []
  const fake = {
    rpc: async (name: string, args: { p_archived?: boolean }) => {
      if (name === 'knowledge_list') {
        calls.push(Boolean(args.p_archived))
        return { data: args.p_archived ? opts.archived : [], error: null }
      }
      if (name === 'knowledge_counts')
        return { data: [{ ready: opts.active, pending: 0, failed: 0 }], error: null }
      return { data: [], error: null }
    },
    from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
  } as unknown as AppSupabaseClient
  return { fake, calls }
}

describe('readKnowledge › hasArchived', () => {
  it('sem material ativo, olha os arquivados', async () => {
    const { fake, calls } = client({ active: 0, archived: [row] })
    expect((await readKnowledge(fake, ORG, false)).hasArchived).toBe(true)
    expect(calls).toEqual([false, true])
  })

  it('nunca teve nada: sem arquivados', async () => {
    const { fake } = client({ active: 0, archived: [] })
    expect((await readKnowledge(fake, ORG, false)).hasArchived).toBe(false)
  })

  it('com material ativo não gasta a segunda leitura', async () => {
    const { fake, calls } = client({ active: 2, archived: [row] })
    expect((await readKnowledge(fake, ORG, false)).hasArchived).toBe(false)
    expect(calls).toEqual([false])
  })
})

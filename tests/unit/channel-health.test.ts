import { describe, expect, it, vi } from 'vitest'
import { createChannelDb } from '@/lib/channels/db'
import type { AppSupabaseClient } from '@/lib/supabase/types'

describe('estado vindo do webhook', () => {
  it('nunca reativa um canal desconectado', async () => {
    const calls: unknown[][] = []
    const query: Record<string, unknown> = {
      then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
    }
    for (const name of ['from', 'update', 'eq', 'neq']) {
      query[name] = vi.fn((...args: unknown[]) => {
        calls.push([name, ...args])
        return query
      })
    }
    await createChannelDb(query as unknown as AppSupabaseClient).setChannelSession(
      'ch-1',
      'connected',
    )
    expect(calls).toContainEqual(['neq', 'status', 'disabled'])
    // O relógio de sessão presa não sobrevive a um canal que já saiu de "a ligar".
    expect(calls).toContainEqual([
      'update',
      expect.objectContaining({ starting_since: null, health_restarts: 0 }),
    ])
  })
})

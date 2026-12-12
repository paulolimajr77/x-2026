import { describe, expect, it, vi } from 'vitest'
import { createChannelDb } from '@/lib/channels/db'
import { evaluateStarting, MAX_RESTARTS, STARTING_LIMIT_MS } from '@/lib/channels/health-rules'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const now = new Date('2026-12-12T12:00:00.000Z')
const ago = (ms: number) => new Date(now.getTime() - ms)

describe('evaluateStarting', () => {
  const run = (wahaStatus: string, startingSince: Date | null, restarts: number) =>
    evaluateStarting({ wahaStatus, startingSince, restarts, now })

  it('limites', () => {
    expect([STARTING_LIMIT_MS, MAX_RESTARTS]).toEqual([300_000, 3])
  })

  it('começou a iniciar agora: marca a hora', () => {
    expect(run('STARTING', null, 0)).toEqual({ startingSince: now, restarts: 0, action: 'none' })
  })

  it('até 5 min exatos só espera', () => {
    const since = ago(STARTING_LIMIT_MS)
    expect(run('STARTING', since, 1)).toEqual({
      startingSince: since,
      restarts: 1,
      action: 'none',
    })
  })

  it.each([0, 1, 2])('mais de 5 min com %i reinícios: reinicia', (restarts) => {
    expect(run('STARTING', ago(STARTING_LIMIT_MS + 1), restarts)).toEqual({
      startingSince: now,
      restarts: restarts + 1,
      action: 'restart',
    })
  })

  it('depois de 3 reinícios: desiste', () => {
    expect(run('STARTING', ago(STARTING_LIMIT_MS + 1), 3).action).toBe('fail')
  })

  it.each(['WORKING', 'SCAN_QR_CODE', 'STOPPED', 'FAILED'])('%s zera a contagem', (status) => {
    expect(run(status, ago(STARTING_LIMIT_MS * 2), 2)).toEqual({
      startingSince: null,
      restarts: 0,
      action: 'none',
    })
  })
})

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

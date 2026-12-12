import { describe, expect, it, vi } from 'vitest'
import {
  AFTER_INGEST_ORDER,
  runAfterIngest,
  type AfterIngestContext,
  type AfterIngestHandlers,
} from '@/lib/channels/after-ingest'

const CTX: AfterIngestContext = {
  channelId: 'ch-1',
  organizationId: 'org-a',
  conversationId: 'cv-1',
  contactId: 'ct-1',
  messageId: 'm-1',
}

describe('runAfterIngest', () => {
  it('a ordem dos passos está travada', () => {
    expect(AFTER_INGEST_ORDER).toEqual([
      'internal_contact',
      'opt_out',
      'survey_reply',
      'only_human',
      'followup_reply',
      'dispatch',
    ])
  })

  it('roda os handlers na ordem do contrato, mesmo dados fora de ordem', async () => {
    const calls: string[] = []
    const handlers: AfterIngestHandlers = {
      dispatch: async () => void calls.push('dispatch'),
      opt_out: async () => void calls.push('opt_out'),
      followup_reply: async () => void calls.push('followup_reply'),
      internal_contact: async () => void calls.push('internal_contact'),
    }
    const out = await runAfterIngest(CTX, handlers)
    expect(calls).toEqual(['internal_contact', 'opt_out', 'followup_reply', 'dispatch'])
    expect(out.ran).toEqual(['internal_contact', 'opt_out', 'followup_reply', 'dispatch'])
    expect(out.failed).toEqual([])
  })

  it('cada handler recebe o contexto', async () => {
    const h = vi.fn(async () => {})
    await runAfterIngest(CTX, { dispatch: h })
    expect(h).toHaveBeenCalledWith(CTX)
  })

  it('handler que lança não impede os próximos: falha para dentro', async () => {
    const calls: string[] = []
    const onError = vi.fn()
    const boom = new Error('boom')
    const out = await runAfterIngest(
      CTX,
      {
        opt_out: async () => {
          throw boom
        },
        only_human: async () => void calls.push('only_human'),
        dispatch: async () => void calls.push('dispatch'),
      },
      onError,
    )
    expect(calls).toEqual(['only_human', 'dispatch'])
    expect(out.failed).toEqual(['opt_out'])
    expect(out.ran).toEqual(['only_human', 'dispatch'])
    expect(onError).toHaveBeenCalledWith('opt_out', boom)
  })

  it('sem onError, a falha não vaza como exceção', async () => {
    await expect(
      runAfterIngest(CTX, {
        dispatch: async () => {
          throw new Error('x')
        },
      }),
    ).resolves.toEqual({ ran: [], failed: ['dispatch'] })
  })

  it('handler ausente é pulado; sem nenhum handler não roda nada', async () => {
    await expect(runAfterIngest(CTX, {})).resolves.toEqual({ ran: [], failed: [] })
  })
})

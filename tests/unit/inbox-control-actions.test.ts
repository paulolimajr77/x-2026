// Erro do banco vira chave de texto na tela; entrada inválida não chega ao banco.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as inbox from '@/lib/inbox/actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'

const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  permission: vi.fn(),
}))
vi.mock('@/lib/tenancy/write-org', () => ({
  getOrgForWrite: async () => ({ org: { id: 'b0000000-0000-4000-8000-00000000000b' } }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: spies.permission }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
}))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))

const fail = (message: string, code = 'P0001') =>
  spies.rpc.mockResolvedValue({ data: null, error: { code, message } })

beforeEach(() => {
  spies.rpc.mockReset().mockResolvedValue({ data: null, error: null })
  spies.permission.mockReset().mockResolvedValue({ allowed: true })
})

describe('erros do banco viram texto', () => {
  it.each([
    [
      'assignment_conflict',
      'assignmentConflict',
      () => inbox.assignConversation(ORG, ID, ID, null),
    ],
    ['assignee_invalid', 'assigneeInvalid', () => inbox.assignConversation(ORG, ID, ID, null)],
    ['conversation_closed', 'conversationClosed', () => inbox.pauseAi(ORG, ID, 30)],
    ['assignee_invalid', 'assigneeInvalid', () => inbox.saveChannelResponsibles(ORG, ID, [ID])],
    ['channel_not_found', 'channelNotFound', () => inbox.saveChannelResponsibles(ORG, ID, [])],
  ])('%s -> %s', async (message, key, call) => {
    fail(message)
    expect(await call()).toEqual({ ok: false, error: key })
    expect(ptBR.inbox.errors).toHaveProperty(key)
    expect(ptPT.inbox.errors).toHaveProperty(key)
  })
})

describe('o que vai ao banco', () => {
  it('atribuir leva o responsável que a tela via', async () => {
    await inbox.assignConversation(ORG, ID, null, ID)
    expect(spies.rpc).toHaveBeenCalledWith('assign_conversation', {
      p_org: ORG,
      p_conversation_id: ID,
      p_user_id: null,
      p_expected: ID,
    })
  })

  it('pausar, devolver e encerrar', async () => {
    await inbox.pauseAi(ORG, ID, null)
    await inbox.resumeAi(ORG, ID)
    await inbox.setConversationStatus(ORG, ID, 'closed', true)
    expect(spies.rpc.mock.calls).toEqual([
      ['set_ai_pause', { p_org: ORG, p_conversation_id: ID, p_minutes: null }],
      ['resume_ai', { p_org: ORG, p_conversation_id: ID }],
      [
        'set_conversation_status',
        { p_org: ORG, p_conversation_id: ID, p_status: 'closed', p_resume_ai: true },
      ],
    ])
  })

  it.each([
    ['duração fora da lista', () => inbox.pauseAi(ORG, ID, 45 as never)],
    ['estado inventado', () => inbox.setConversationStatus(ORG, ID, 'x' as never, false)],
    ['conversa que não é id', () => inbox.resumeAi(ORG, 'x')],
    ['lista com lixo', () => inbox.saveChannelResponsibles(ORG, ID, ['x'])],
    ['espera negativa', () => inbox.saveServiceSettings(ORG, true, -1)],
    ['espera acima de 240', () => inbox.saveServiceSettings(ORG, true, 241)],
    ['espera quebrada', () => inbox.saveServiceSettings(ORG, true, 1.5)],
  ])('recusa antes do banco: %s', async (_, call) => {
    expect(await call()).toEqual({ ok: false, error: 'generic' })
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('permissão no servidor', () => {
  const REPLY = 'ai_channels.conversations_reply'
  it.each([
    [REPLY, () => inbox.assignConversation(ORG, ID, ID, null)],
    [REPLY, () => inbox.pauseAi(ORG, ID, 30)],
    [REPLY, () => inbox.resumeAi(ORG, ID)],
    [REPLY, () => inbox.setConversationStatus(ORG, ID, 'open', false)],
    ['clinic_settings.hours_edit', () => inbox.saveServiceSettings(ORG, true, 30)],
  ])('sem %s nada é gravado', async (key, call) => {
    spies.permission.mockImplementation(async (asked: string) => ({ allowed: asked !== key }))
    expect(await call()).toEqual({ ok: false, error: 'forbidden' })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('responsáveis: basta uma das duas permissões de ligar canal; sem nenhuma, recusa', async () => {
    spies.permission.mockImplementation(async (asked: string) => ({
      allowed: asked === 'automations.whatsapp_connect',
    }))
    expect(await inbox.saveChannelResponsibles(ORG, ID, [ID])).toEqual({ ok: true })
    spies.rpc.mockClear()
    spies.permission.mockImplementation(async (asked: string) => ({ allowed: asked === REPLY }))
    expect(await inbox.saveChannelResponsibles(ORG, ID, [ID])).toEqual({
      ok: false,
      error: 'forbidden',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

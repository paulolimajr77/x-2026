// 2.4n: o que NÃO vira aviso, o corpo, a tela bloqueada e o prefixo do título.
import { describe, expect, it } from 'vitest'
import { withUnreadPrefix } from '@/hooks/notifications/useTitleCount'
import { redactForLockScreen, parseLockScreen } from '@/lib/notifications/lock-screen'
import { noticeBody, truncateNoticeBody } from '@/lib/notifications/notice-body'
import { isFreshNotice, shouldNotifyInbound } from '@/lib/notifications/policy'

const base = {
  direction: 'in',
  status: 'received',
  conversationId: 'c1',
  openConversationId: null,
  tabFocused: false,
}

describe('shouldNotifyInbound', () => {
  it('mensagem de paciente avisa', () => expect(shouldNotifyInbound(base)).toBe(true))
  it('saída e rascunho não', () => {
    expect(shouldNotifyInbound({ ...base, direction: 'out' })).toBe(false)
    expect(shouldNotifyInbound({ ...base, status: 'draft' })).toBe(false)
    expect(shouldNotifyInbound({ ...base, direction: undefined })).toBe(false)
  })
  it('sem conversa não', () =>
    expect(shouldNotifyInbound({ ...base, conversationId: null })).toBe(false))
  it('a conversa aberta com a aba em foco não; aba sem foco sim', () => {
    expect(shouldNotifyInbound({ ...base, openConversationId: 'c1', tabFocused: true })).toBe(false)
    expect(shouldNotifyInbound({ ...base, openConversationId: 'c1', tabFocused: false })).toBe(true)
    expect(shouldNotifyInbound({ ...base, openConversationId: 'outra', tabFocused: true })).toBe(
      true,
    )
  })
})

describe('isFreshNotice (relógio do servidor)', () => {
  const now = '2026-12-22T10:00:00Z'
  it('até 2 minutos avisa; depois cala', () => {
    expect(isFreshNotice('2026-12-22T09:58:00Z', now)).toBe(true)
    expect(isFreshNotice('2026-12-22T09:57:59Z', now)).toBe(false)
  })
  it('data ruim ou ausente não avisa', () => {
    expect(isFreshNotice(null, now)).toBe(false)
    expect(isFreshNotice('lixo', now)).toBe(false)
  })
})

describe('corpo do aviso', () => {
  it('corta em 140 por caractere, sem partir emoji', () => {
    const body = truncateNoticeBody('😀'.repeat(300))
    expect(Array.from(body)).toHaveLength(140)
    expect(body.endsWith('…')).toBe(true)
    expect(body).not.toContain('\ufffd')
  })
  it('junta espaços, aceita texto curto e só espaços', () => {
    expect(truncateNoticeBody('  olá   mundo \n ')).toBe('olá mundo')
    expect(noticeBody('   ', 'Foto')).toBe('Foto')
    expect(noticeBody(null, null)).toBe('')
    expect(noticeBody('x'.repeat(5000), null)).toHaveLength(140)
  })
})

describe('tela bloqueada', () => {
  const notice = { title: 'Maria Santos', body: 'Tenho uma consulta' }
  const neutral = { title: 'Nova mensagem', body: '' }
  it('padrão oculto: nem nome nem texto', () =>
    expect(redactForLockScreen(notice, 'hidden', neutral)).toEqual(neutral))
  it('só o nome', () =>
    expect(redactForLockScreen(notice, 'name', neutral)).toEqual({
      title: 'Maria Santos',
      body: '',
    }))
  it('só o nome: pedido de pessoa e atribuição mantêm o título e levam o nome do paciente no corpo', () => {
    const handoff = { title: 'Aguarda uma pessoa', body: 'Maria Santos' }
    expect(redactForLockScreen(handoff, 'name', neutral, true)).toEqual(handoff)
    expect(redactForLockScreen(handoff, 'hidden', neutral, true)).toEqual(neutral)
  })
  it('nome e texto', () =>
    expect(redactForLockScreen(notice, 'name_and_text', neutral)).toEqual(notice))
  it('valor desconhecido cai no oculto e não leva campo extra', () => {
    expect(parseLockScreen('qualquer')).toBe('hidden')
    expect(
      redactForLockScreen({ ...notice, secret: 'x' } as never, parseLockScreen(7), neutral),
    ).toEqual(neutral)
  })
})

describe('prefixo do título da aba', () => {
  it('põe, troca e tira, sem duplicar', () => {
    expect(withUnreadPrefix('Agenda', 3)).toBe('(3) Agenda')
    expect(withUnreadPrefix('(3) Agenda', 3)).toBe('(3) Agenda')
    expect(withUnreadPrefix('(3) Agenda', 4)).toBe('(4) Agenda')
    expect(withUnreadPrefix('(3) Agenda', 0)).toBe('Agenda')
    expect(withUnreadPrefix('Agenda', 1000)).toBe('(99+) Agenda')
  })
})

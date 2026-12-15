// @vitest-environment jsdom
// Cabeçalho, modal de responsáveis e cartão de Atendimento: o que o clique faz e o que não faz.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboxRow } from '@/lib/inbox/types'

const mock = vi.hoisted(() => ({
  refresh: vi.fn(),
  assign: vi.fn(),
  resume: vi.fn(),
  responsibles: vi.fn(),
  settings: vi.fn(),
  internal: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mock.refresh }) }))
vi.mock('next-intl', () => ({
  useLocale: () => 'pt-PT',
  useTranslations: () => (key: string) => key,
}))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org' }))
vi.mock('@/lib/inbox/actions', () => ({
  assignConversation: mock.assign,
  pauseAi: vi.fn(),
  resumeAi: mock.resume,
  setContactInternal: mock.internal,
  setConversationStatus: vi.fn(),
  saveChannelResponsibles: mock.responsibles,
  saveServiceSettings: mock.settings,
}))

import { ResponsiblesDialog } from '@/components/channels/ResponsiblesDialog'
import { ConversationHeader } from '@/components/inbox/ConversationHeader'
import { ServiceSettingsCard } from '@/components/settings/service/ServiceSettingsCard'

beforeEach(() => {
  mock.assign.mockReset().mockResolvedValue({ ok: true })
  mock.resume.mockReset()
  mock.responsibles.mockReset().mockResolvedValue({ ok: true })
  mock.settings.mockReset().mockResolvedValue({ ok: true })
  mock.refresh.mockReset()
  mock.internal.mockReset().mockResolvedValue({ ok: true })
})
afterEach(cleanup)

const header = (row: Partial<InboxRow>) =>
  render(
    <ConversationHeader
      row={
        {
          id: 'c1',
          shown_name: 'Rui',
          channel_name: 'Recepção',
          status: 'open',
          assignee_id: 'u1',
          assignee_name: 'Rita',
          ai_paused_until: null,
          ai_paused_indefinitely: true,
          handoff_at: null,
          waiting_human: false,
          ...row,
        } as InboxRow
      }
      now={new Date('2026-12-15T12:00:00Z')}
      timezone="Europe/Lisbon"
      canReply
      ai
      me="u0"
      assignees={[
        { user_id: 'u0', name: 'Ana' },
        { user_id: 'u1', name: 'Rita' },
      ]}
      onError={vi.fn()}
      onActed={vi.fn()}
      onOpenCard={vi.fn()}
    />,
  )
const openAssign = () =>
  fireEvent.keyDown(screen.getByRole('button', { name: 'control.assign' }), { key: 'Enter' })

describe('cabeçalho', () => {
  it('encerrada: sem "Soltar", e atribuir pede confirmação porque reabre', async () => {
    header({ status: 'closed' })
    openAssign()
    expect(screen.queryByRole('menuitem', { name: 'control.release' })).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Ana' })))
    expect(mock.assign).not.toHaveBeenCalled()
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'control.assignReopen' })),
    )
    expect(mock.assign).toHaveBeenCalledWith('org', 'c1', 'u0', 'u1')
  })

  it('aberta: "Soltar" existe e atribuir grava na hora', async () => {
    header({})
    openAssign()
    expect(screen.getByRole('menuitem', { name: 'control.release' })).toBeDefined()
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Ana' })))
    expect(mock.assign).toHaveBeenCalledWith('org', 'c1', 'u0', 'u1')
  })

  it('contato interno: o item do menu pede confirmação e só então grava', async () => {
    header({ is_internal: false })
    fireEvent.keyDown(screen.getByTestId('conversation-menu'), { key: 'Enter' })
    await act(async () =>
      fireEvent.click(screen.getByRole('menuitem', { name: /control.internalOn/ })),
    )
    expect(mock.internal).not.toHaveBeenCalled()
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'control.internalOn' })),
    )
    expect(mock.internal).toHaveBeenCalledWith('org', 'c1', true)
  })

  it('contato já interno: mostra a faixa e o item desmarca', async () => {
    header({
      is_internal: true,
      // never: a linha real traz null; o tipo parcial do teste só aceita string.
      assignee_id: null as never,
      assignee_name: null as never,
      ai_paused_indefinitely: false,
    })
    expect(screen.getByTestId('internal-strip')).toBeDefined()
    fireEvent.keyDown(screen.getByTestId('conversation-menu'), { key: 'Enter' })
    await act(async () =>
      fireEvent.click(screen.getByRole('menuitem', { name: /control.internalOff/ })),
    )
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'control.internalOff' })),
    )
    expect(mock.internal).toHaveBeenCalledWith('org', 'c1', false)
  })

  it('enquanto grava o botão fica desligado: duplo clique é um gesto só', async () => {
    // Uma ação sem fim prenderia as transições dos testes seguintes (React 19).
    let finish!: (v: { ok: true }) => void
    mock.resume.mockReturnValue(new Promise((done) => (finish = done)))
    header({})
    const button = screen.getByRole('button', { name: 'control.resume' })
    await act(async () => fireEvent.click(button))
    await act(async () => fireEvent.click(button))
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(mock.resume).toHaveBeenCalledTimes(1)
    await act(async () => finish({ ok: true }))
  })
})

describe('responsáveis por número', () => {
  const dialog = (people: { user_id: string; name: string }[]) => (
    <ResponsiblesDialog
      channelId="ch"
      channelName="Recepção"
      selected={['u0', 'u1']}
      people={people}
      onClose={vi.fn()}
    />
  )
  const both = [
    { user_id: 'u0', name: 'Ana' },
    { user_id: 'u1', name: 'Rita' },
  ]
  const save = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })))

  it('recusa por alguém que saiu: relê a lista e a próxima vez guarda sem essa pessoa', async () => {
    mock.responsibles.mockResolvedValueOnce({ ok: false, error: 'assigneeInvalid' })
    const { rerender } = render(dialog(both))
    await save()
    expect(mock.refresh).toHaveBeenCalled()
    rerender(dialog(both.slice(0, 1)))
    const button = screen.getByRole('button', { name: 'save' })
    await vi.waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    await save()
    expect(mock.responsibles).toHaveBeenLastCalledWith('org', 'ch', ['u0'])
  })
})

describe('cartão de Atendimento', () => {
  const save = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })))

  it('valor fora da faixa avisa sem chamar o servidor', async () => {
    render(<ServiceSettingsCard sign={false} waitMinutes={30} />)
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '241' } })
    await save()
    expect((await screen.findByRole('alert')).textContent).toBe('errors.invalid')
    expect(mock.settings).not.toHaveBeenCalled()
  })

  it('falha do servidor não diz que o valor está errado', async () => {
    mock.settings.mockResolvedValue({ ok: false, error: 'generic' })
    render(<ServiceSettingsCard sign={false} waitMinutes={30} />)
    await save()
    expect((await screen.findByRole('alert')).textContent).toBe('errors.generic')
  })
})

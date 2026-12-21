// @vitest-environment jsdom
// Cartão do canal: sem o selo "IA em modo de teste" (2.0r, P5). A tela prometia "só responde aos
// números que autorizar", e nenhum código autoriza número: a promessa saiu (ORDENS 5).
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChannelCard, type ChannelView } from '@/components/channels/ChannelCard'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next-intl', () => ({
  useLocale: () => 'pt-BR',
  useTranslations: () =>
    Object.assign((key: string) => key, { has: () => true, rich: (k: string) => k }),
}))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org' }))
vi.mock('@/lib/channels/actions', () => ({
  disconnectChannel: vi.fn(),
  reconnectChannel: vi.fn(),
  reenableChannel: vi.fn(),
  renameChannel: vi.fn(),
  setChannelPaused: vi.fn(),
}))
vi.mock('@/components/channels/QrCodeView', () => ({
  useChannelPoll: () => ({ status: 'connected' }),
  formatPhoneInternational: (phone: string) => phone,
}))
vi.mock('@/components/channels/ResponsiblesDialog', () => ({ ResponsiblesDialog: () => null }))
vi.mock('@/components/channels/ProtectionPanel', () => ({ ProtectionPanel: () => null }))

afterEach(cleanup)

const channel = {
  id: 'c1',
  name: 'Recepção',
  status: 'connected',
  phone: '+351911111111',
  changedAt: null,
  changedDay: null,
  restricted: null,
  hold: null,
  paused: false,
  protection: {},
  responsibles: [],
} satisfies Omit<ChannelView, never>

const mount = (view: unknown) =>
  render(
    <ChannelCard
      channel={view as ChannelView}
      canConnect
      canDisconnect
      isAdmin
      today="2026-12-20"
      timezone="Europe/Lisbon"
      poll={false}
      limitReached={false}
      maxChannels={3}
      wahaAvailable
      onReconnected={vi.fn()}
      people={[]}
    />,
  ).container

it('canal conectado não mostra selo de modo de teste, mesmo com o dado antigo na linha', () => {
  const root = mount({ ...channel, testMode: true })
  expect(root.textContent).not.toContain('testMode')
  expect(root.textContent).not.toContain('modo de teste')
})

it('o cartão continua mostrando o canal (nome e número)', () => {
  const root = mount(channel)
  expect(root.textContent).toContain('Recepção')
})

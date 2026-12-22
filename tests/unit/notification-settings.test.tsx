// @vitest-environment jsdom
// 2.4n PR B: a tela Definições › Notificações. "Neste aparelho" (tabela dos 3 avisos, permissão do
// navegador, push em breve) e "Da clínica" (o que aparece fora do app com confirmação, cor do canal,
// som próprio). Textos ecoam a chave; o "?" está em todo campo.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ save: vi.fn(), play: vi.fn() }))
vi.mock('next-intl', () => ({
  useLocale: () => 'pt-PT',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org-a' }))
vi.mock('@/lib/notifications/actions', () => ({ saveNoticeSettings: mock.save }))
vi.mock('@/lib/notifications/sounds', async (original) => ({
  ...(await original<typeof import('@/lib/notifications/sounds')>()),
  playCustomSound: mock.play,
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { NotificationSettingsView } from '@/components/settings/notifications/NotificationSettingsView'
import { prefsKey, readPrefs } from '@/lib/notifications/prefs'

const OPTIONS = { lockScreen: 'hidden', channelColor: true, soundId: null } as const
const view = (props: Partial<React.ComponentProps<typeof NotificationSettingsView>> = {}) =>
  render(
    <TooltipProvider>
      <NotificationSettingsView
        userId="u1"
        canDevice
        canClinic
        options={{ ...OPTIONS }}
        {...props}
      />
    </TooltipProvider>,
  )
const stubPermission = (permission: NotificationPermission | 'unsupported') => {
  if (permission === 'unsupported') return vi.stubGlobal('Notification', undefined)
  vi.stubGlobal(
    'Notification',
    Object.assign(vi.fn(), {
      permission,
      requestPermission: vi.fn(async () => permission),
    }),
  )
}
const fetchMock = vi.fn()

beforeEach(() => {
  window.localStorage.clear()
  mock.save.mockReset().mockResolvedValue({ ok: true })
  mock.play.mockReset()
  fetchMock
    .mockReset()
    .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 201 }))
  vi.stubGlobal('fetch', fetchMock)
  stubPermission('default')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('abas', () => {
  it('quem só vê conversas tem só "Neste aparelho"; quem só edita a clínica, só "Da clínica"', () => {
    view({ canClinic: false })
    expect(screen.getByTestId('notice-tab-device')).toBeTruthy()
    expect(screen.queryByTestId('notice-tab-clinic')).toBeNull()
    cleanup()
    view({ canDevice: false })
    expect(screen.queryByTestId('notice-tab-device')).toBeNull()
    expect(screen.getByTestId('notice-tab-clinic')).toBeTruthy()
    expect(screen.getByTestId('lock-hidden')).toBeTruthy()
  })
  it('as duas permissões: as duas abas, a do aparelho primeiro', () => {
    view()
    expect(screen.getAllByRole('tab').map((t) => t.getAttribute('data-testid'))).toEqual([
      'notice-tab-device',
      'notice-tab-clinic',
    ])
  })
})

describe('Neste aparelho', () => {
  it('tabela: 3 avisos × Na tela, No navegador, Som, tudo ligado de fábrica, e "?" em cada campo', () => {
    stubPermission('granted')
    view({ canClinic: false })
    for (const kind of ['message_inbound', 'conversation_assigned', 'handoff'])
      for (const channel of ['screen', 'browser', 'sound'])
        expect(screen.getByTestId(`pref-${kind}-${channel}`).getAttribute('aria-checked')).toBe(
          'true',
        )
    // 9 interruptores + o do aparelho + o push: todo campo tem o seu "?".
    expect(screen.getAllByRole('button', { name: /^help/ }).length).toBeGreaterThanOrEqual(5)
  })
  it('mudar um interruptor guarda por pessoa e clínica neste aparelho', () => {
    stubPermission('granted')
    view({ canClinic: false })
    fireEvent.click(screen.getByTestId('pref-handoff-sound'))
    expect(readPrefs('u1', 'org-a').handoff.sound).toBe(false)
    expect(readPrefs('u1', 'org-a').handoff.screen).toBe(true)
    expect(readPrefs('u1', 'org-b').handoff.sound).toBe(true)
    expect(window.localStorage.getItem(prefsKey('u1', 'org-a'))).toBeTruthy()
    expect(screen.getByTestId('pref-handoff-sound').getAttribute('aria-checked')).toBe('false')
  })
  it('permissão por pedir: botão que pede; "No navegador" fica desabilitado até aceitar', async () => {
    view({ canClinic: false })
    expect(screen.getByTestId('perm-state').getAttribute('data-state')).toBe('default')
    expect(screen.getByTestId('pref-handoff-browser').hasAttribute('disabled')).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByTestId('perm-ask'))
    })
    expect(
      (Notification as unknown as { requestPermission: () => void }).requestPermission,
    ).toHaveBeenCalled()
  })
  it('permissão ligada: diz que está ligada e deixa desligar só neste aparelho', () => {
    stubPermission('granted')
    view({ canClinic: false })
    expect(screen.getByTestId('perm-state').getAttribute('data-state')).toBe('granted')
    expect(screen.queryByTestId('perm-ask')).toBeNull()
    fireEvent.click(screen.getByTestId('alerts-switch'))
    expect(window.localStorage.getItem('alerts.enabled')).toBe('0')
    expect(screen.getByTestId('pref-handoff-browser').hasAttribute('disabled')).toBe(true)
  })
  it('permissão bloqueada: o passo para desbloquear e nenhum botão de pedir', () => {
    stubPermission('denied')
    view({ canClinic: false })
    expect(screen.getByTestId('perm-state').getAttribute('data-state')).toBe('denied')
    expect(screen.getByTestId('perm-unblock')).toBeTruthy()
    expect(screen.queryByTestId('perm-ask')).toBeNull()
  })
  it('navegador sem Notification: diz que não aceita, sem botão', () => {
    stubPermission('unsupported')
    view({ canClinic: false })
    expect(screen.getByTestId('perm-state').getAttribute('data-state')).toBe('unsupported')
    expect(screen.queryByTestId('perm-ask')).toBeNull()
  })
  it('push com o app fechado: desabilitado, "Em breve" e o motivo', () => {
    view({ canClinic: false })
    const push = screen.getByTestId('push-soon')
    expect(within(push).getByText('push.soon')).toBeTruthy()
    expect(within(push).getByRole('switch').hasAttribute('disabled')).toBe(true)
  })
})

describe('Da clínica', () => {
  const clinic = () => view({ canDevice: false })

  it('o padrão é não mostrar nada fora do app, com cor ligada e som do produto', () => {
    clinic()
    expect(screen.getByTestId('lock-hidden').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('color-switch').getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByTestId('sound-reset')).toBeNull()
  })
  it('"Só o nome" aplica direto; "Nome e texto" pede confirmação e só vale depois dela', () => {
    clinic()
    fireEvent.click(screen.getByTestId('lock-name'))
    expect(screen.queryByTestId('confirm-dialog')).toBeNull()
    expect(screen.getByTestId('lock-name').getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByTestId('lock-name_and_text'))
    expect(screen.getByTestId('confirm-dialog')).toBeTruthy()
    // Sem confirmar, a escolha anterior continua.
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(screen.getByTestId('lock-name').getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByTestId('lock-name_and_text'))
    fireEvent.click(screen.getByTestId('confirm-dialog-yes'))
    expect(screen.getByTestId('lock-name_and_text').getAttribute('aria-checked')).toBe('true')
  })
  it('salvar manda a clínica da tela, o modo e a cor; nada grava antes do botão', async () => {
    clinic()
    fireEvent.click(screen.getByTestId('lock-name'))
    fireEvent.click(screen.getByTestId('color-switch'))
    expect(mock.save).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByTestId('notice-save'))
    })
    expect(mock.save).toHaveBeenCalledWith('org-a', 'name', false)
    expect(await screen.findByText('saved')).toBeTruthy()
  })
  it('erro do servidor aparece com o texto da chave, sem esconder o que a pessoa escolheu', async () => {
    mock.save.mockResolvedValue({ ok: false, error: 'forbidden' })
    clinic()
    fireEvent.click(screen.getByTestId('lock-name'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('notice-save'))
    })
    expect(await screen.findByText('errors.forbidden')).toBeTruthy()
    expect(screen.getByTestId('lock-name').getAttribute('aria-checked')).toBe('true')
  })
  it('som próprio: envia o arquivo para a clínica da tela e mostra que há som próprio', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, soundId: 'novo' }), { status: 201 }),
    )
    clinic()
    const file = new File([new Uint8Array([0x49, 0x44, 0x33])], 'campainha.mp3', {
      type: 'audio/mpeg',
    })
    await act(async () => {
      fireEvent.change(screen.getByTestId('sound-upload'), { target: { files: [file] } })
    })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/v1/settings/sounds/handoff?org=org-a')
    expect(init.method).toBe('POST')
    expect((init.body as FormData).get('file')).toBeInstanceOf(File)
    expect(await screen.findByTestId('sound-reset')).toBeTruthy()
  })
  it('arquivo acima de 1 MB é recusado na tela, sem enviar', async () => {
    clinic()
    const big = new File([new Uint8Array(1024 * 1024 + 1)], 'grande.mp3')
    await act(async () => {
      fireEvent.change(screen.getByTestId('sound-upload'), { target: { files: [big] } })
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await screen.findByText('sound.errors.tooBig')).toBeTruthy()
  })
  it('recusa do servidor (arquivo que não é áudio) mostra o motivo', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: 'unsupported' }), { status: 415 }),
    )
    clinic()
    await act(async () => {
      fireEvent.change(screen.getByTestId('sound-upload'), {
        target: { files: [new File(['x'], 'falso.mp3')] },
      })
    })
    expect(await screen.findByText('sound.errors.unsupported')).toBeTruthy()
    expect(screen.queryByTestId('sound-reset')).toBeNull()
  })
  it('com som próprio: ouvir toca o arquivo da clínica; voltar ao do sistema pede confirmação', async () => {
    view({ canDevice: false, options: { ...OPTIONS, soundId: 'abc' } })
    fireEvent.click(screen.getByTestId('sound-play'))
    expect(mock.play).toHaveBeenCalledWith(
      '/api/v1/settings/sounds/handoff?org=org-a&v=abc',
      'attention',
    )

    fireEvent.click(screen.getByTestId('sound-reset'))
    expect(fetchMock).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-yes'))
    })
    expect(fetchMock.mock.calls[0]![1].method).toBe('DELETE')
    await waitFor(() => expect(screen.queryByTestId('sound-reset')).toBeNull())
  })
  it('todo campo da aba tem o "?"', () => {
    clinic()
    expect(screen.getAllByRole('button', { name: /^help/ }).length).toBeGreaterThanOrEqual(3)
  })
})

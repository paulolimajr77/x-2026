// @vitest-environment jsdom
// 2.4n PR B: a permissão do navegador na tela de Notificações: pedir, ligada, bloqueada e "este
// navegador não aceita", e o interruptor "alertas" deste aparelho. O estado é lido no desenho,
// sem controle que muda sozinho depois da hidratação.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNotificationPermission } from '@/hooks/notifications/useNotificationPermission'
import { areAlertsEnabled, getPermission, setAlertsEnabled } from '@/lib/notifications/permission'

const stubNotification = (permission: NotificationPermission, onRequest?: () => void) =>
  vi.stubGlobal(
    'Notification',
    Object.assign(vi.fn(), {
      permission,
      requestPermission: vi.fn(async () => {
        onRequest?.()
        return (Notification as unknown as { permission: NotificationPermission }).permission
      }),
    }),
  )

beforeEach(() => window.localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('estado da permissão', () => {
  it('navegador sem Notification: "unsupported" e nunca avisa', () => {
    vi.stubGlobal('Notification', undefined)
    expect(getPermission()).toBe('unsupported')
    expect(areAlertsEnabled()).toBe(false)
    const { result } = renderHook(() => useNotificationPermission())
    expect(result.current.permission).toBe('unsupported')
  })

  it('"default" pede, "granted" liga, "denied" mostra bloqueada, e o hook acompanha a mudança', async () => {
    stubNotification('default')
    const { result } = renderHook(() => useNotificationPermission())
    expect(result.current.permission).toBe('default')
    expect(result.current.enabled).toBe(false)

    // A pessoa aceita no diálogo do navegador.
    ;(Notification as unknown as { permission: string }).permission = 'granted'
    await act(async () => {
      await result.current.request()
    })
    expect(result.current.permission).toBe('granted')
    expect(result.current.enabled).toBe(true)

    ;(Notification as unknown as { permission: string }).permission = 'denied'
    await act(async () => {
      await result.current.request()
    })
    expect(result.current.permission).toBe('denied')
    expect(result.current.enabled).toBe(false)
  })

  it('o interruptor deste aparelho desliga o aviso do navegador sem mexer na permissão', () => {
    stubNotification('granted')
    const { result } = renderHook(() => useNotificationPermission())
    expect(result.current.enabled).toBe(true)
    act(() => result.current.setEnabled(false))
    expect(window.localStorage.getItem('alerts.enabled')).toBe('0')
    expect(result.current.enabled).toBe(false)
    expect(getPermission()).toBe('granted')
    act(() => result.current.setEnabled(true))
    expect(result.current.enabled).toBe(true)
    setAlertsEnabled(false)
    expect(areAlertsEnabled()).toBe(false)
  })

  it('pedir com a permissão já negada não reabre o diálogo e não lança erro', async () => {
    stubNotification('denied')
    const { result } = renderHook(() => useNotificationPermission())
    await act(async () => {
      await result.current.request()
    })
    expect(result.current.permission).toBe('denied')
  })

  it('requestPermission que lança (navegador antigo) deixa o estado como estava', async () => {
    vi.stubGlobal(
      'Notification',
      Object.assign(vi.fn(), {
        permission: 'default',
        requestPermission: vi.fn(() => {
          throw new Error('x')
        }),
      }),
    )
    const { result } = renderHook(() => useNotificationPermission())
    await act(async () => {
      await result.current.request()
    })
    expect(result.current.permission).toBe('default')
  })
})

'use client'
// A permissão do navegador para a tela de Notificações (porte de useNotificationPermission do
// Deskcomm, sem inscrição de push). Lida pelo desenho (sem controle que muda sozinho depois da
// hidratação): no servidor vale "default" e o navegador corrige no primeiro quadro.
import { useCallback, useSyncExternalStore } from 'react'
import {
  areAlertsEnabled,
  getPermission,
  requestPermission,
  setAlertsEnabled,
  subscribePermission,
  type PermissionState,
} from '@/lib/notifications/permission'

const snapshot = () => `${getPermission()}|${areAlertsEnabled() ? 1 : 0}`

export function useNotificationPermission(): {
  permission: PermissionState
  /** Permissão dada E interruptor deste aparelho ligado. */
  enabled: boolean
  request: () => Promise<void>
  setEnabled: (enabled: boolean) => void
} {
  const value = useSyncExternalStore(subscribePermission, snapshot, () => 'default|0')
  const [permission, enabled] = value.split('|')
  return {
    permission: permission as PermissionState,
    enabled: enabled === '1',
    request: useCallback(async () => void (await requestPermission()), []),
    setEnabled: setAlertsEnabled,
  }
}

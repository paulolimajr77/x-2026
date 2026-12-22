// Permissão do navegador e a chave "alertas" deste aparelho (porte de lib/notifications/permission.ts
// do Deskcomm). `assinarPermissao` serve ao useSyncExternalStore: a permissão é lida no desenho,
// sem controle que muda sozinho depois.
export type PermissionState = NotificationPermission | 'unsupported'

const ALERTS_KEY = 'alerts.enabled'
const listeners = new Set<() => void>()

export function subscribePermission(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPermission(): PermissionState {
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission
}

export async function requestPermission(): Promise<PermissionState> {
  if (typeof Notification === 'undefined') return 'unsupported'
  const result = await Notification.requestPermission()
  for (const listener of listeners) listener()
  return result
}

/** Dada a permissão, o aviso do navegador sai, a não ser que esta pessoa o tenha desligado aqui. */
export function areAlertsEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (window.localStorage.getItem(ALERTS_KEY) === '0') return false
  } catch {
    // localStorage bloqueado: vale a permissão
  }
  return getPermission() === 'granted'
}

export function setAlertsEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(ALERTS_KEY, on ? '1' : '0')
  } catch {
    // só deixa de ser lembrado
  }
}

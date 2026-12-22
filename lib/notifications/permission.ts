// Permissão do navegador e a chave "alertas" deste aparelho (porte de lib/notifications/permission.ts
// do Deskcomm). Pedir a permissão e ligar/desligar aqui é do PR B (Definições › Notificações).
export type PermissionState = NotificationPermission | 'unsupported'

const ALERTS_KEY = 'alerts.enabled'

export function getPermission(): PermissionState {
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission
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

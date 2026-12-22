// Permissão do navegador e a chave "alertas" deste aparelho (porte de lib/notifications/permission.ts
// do Deskcomm). O pedido e o interruptor ficam em Definições › Notificações; o aviso do navegador
// (emit.ts) só sai com a permissão dada e o interruptor ligado. Sem inscrição de push (2.23).
export type PermissionState = NotificationPermission | 'unsupported'

const ALERTS_KEY = 'alerts.enabled'
/** Quem escuta o estado nesta aba (o evento `storage` só chega às outras). */
export const PERMISSION_EVENT = 'notify-permission-changed'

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

const announce = () => window.dispatchEvent(new Event(PERMISSION_EVENT))

/** Liga ou desliga o aviso do navegador SÓ neste aparelho (a permissão do navegador não muda). */
export function setAlertsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(ALERTS_KEY, enabled ? '1' : '0')
  } catch {
    // sem armazenamento: o interruptor não persiste, o estado da permissão continua valendo
  }
  announce()
}

/** Abre o diálogo do navegador (só se ainda não foi decidido). Nunca lança. */
export async function requestPermission(): Promise<PermissionState> {
  if (getPermission() === 'default') {
    try {
      await Notification.requestPermission()
    } catch {
      // navegador antigo ou diálogo fechado: o estado fica como estava
    }
  }
  announce()
  return getPermission()
}

/** Assina mudanças: nesta aba, em outras (`storage`) e na própria permissão (aba de Definições do navegador). */
export function subscribePermission(onChange: () => void): () => void {
  window.addEventListener(PERMISSION_EVENT, onChange)
  window.addEventListener('storage', onChange)
  let status: PermissionStatus | null = null
  void navigator.permissions
    ?.query({ name: 'notifications' })
    .then((s) => {
      status = s
      s.addEventListener('change', onChange)
    })
    .catch(() => undefined)
  return () => {
    window.removeEventListener(PERMISSION_EVENT, onChange)
    window.removeEventListener('storage', onChange)
    status?.removeEventListener('change', onChange)
  }
}

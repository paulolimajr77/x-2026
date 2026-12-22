// O aviso do navegador (porte de lib/notifications/emit.ts do Deskcomm): título, corpo cortado,
// uma etiqueta por conversa (duas abas mostram uma vez) e clique que abre a conversa. Só com
// permissão dada e com a aba SEM foco: com ela à frente, o aviso da tela já basta.
import { NOTIFY_KINDS, type NotifyKind } from './kinds'
import { truncateNoticeBody } from './notice-body'
import { areAlertsEnabled } from './permission'
import { ensureNotifyServiceWorker } from './service-worker'

export type BrowserNotice = {
  kind: NotifyKind
  title: string
  body: string
  /** A conversa: a mesma etiqueta substitui o aviso em vez de empilhar. */
  tag: string
  href: string
}

const absolute = (path: string) => new URL(path, window.location.origin).href

export function emitBrowserNotice(input: BrowserNotice): void {
  if (typeof window === 'undefined' || !areAlertsEnabled()) return
  if (document.visibilityState === 'visible' && document.hasFocus()) return
  const href = absolute(input.href)
  const options: NotificationOptions & { renotify?: boolean } = {
    body: truncateNoticeBody(input.body),
    tag: `${NOTIFY_KINDS[input.kind].tagPrefix}:${input.tag}`,
    renotify: true,
    silent: false,
    data: { href },
  }
  const viaWorker = () =>
    void ensureNotifyServiceWorker()
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => reg.showNotification(input.title, options))
      .catch(() => undefined)
  // Com o worker no controle, o aviso sai por ele (Android exige).
  if (navigator.serviceWorker?.controller) return viaWorker()
  try {
    const notice = new Notification(input.title, options)
    notice.onclick = () => {
      window.focus()
      window.location.assign(href)
      notice.close()
    }
  } catch {
    viaWorker()
  }
}

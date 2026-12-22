/*
 * O service worker do aviso do navegador (porte de public/notify-sw.js do Deskcomm, 2.4n).
 * Faz DUAS coisas e nada além: mostra o aviso que a página pede (o Android exige o registro) e,
 * no clique, leva à janela do app no destino do aviso.
 *
 * Não escuta `push` (o aviso com o app fechado é da 2.23), não guarda nada (nenhum Cache Storage,
 * resposta de API ou HTML autenticado) e não toca em requisição: sem `fetch`.
 */
const HOME = '/conversas'

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

/* Para onde vai o clique: a janela do app em foco, senão a visível, senão qualquer uma. */
function escolherJanela(clientes) {
  return (
    clientes.find((c) => c.focused) ||
    clientes.find((c) => c.visibilityState === 'visible') ||
    clientes[0]
  )
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const origem = self.location.origin
  const href = event.notification.data && event.notification.data.href
  let url = origem + HOME
  try {
    if (href) {
      const destino = new URL(href, origem)
      // Só o próprio site: endereço de fora nunca é aberto.
      if (destino.origin === origem) url = destino.href
    }
  } catch {
    // href inválido: fica a caixa de entrada
  }
  event.waitUntil(
    (async () => {
      const clientes = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const alvo = escolherJanela(clientes)
      if (!alvo) return self.clients.openWindow ? self.clients.openWindow(url) : undefined
      try {
        await alvo.focus()
      } catch {
        // foco recusado: ainda dá para navegar
      }
      try {
        await alvo.navigate(url)
      } catch {
        // janela não controlada por este worker: a página navega sozinha (lib/notifications/notify-open.ts)
        alvo.postMessage({ type: 'notify-open', href: url })
      }
      return undefined
    })(),
  )
})

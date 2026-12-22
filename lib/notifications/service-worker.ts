// Registra o arquivo que mostra o aviso do navegador (obrigatório no Android). Sem evento `push`:
// o aviso com o app fechado é da 2.23.
export async function ensureNotifyServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return null
  try {
    return await navigator.serviceWorker.register('/notify-sw.js', { scope: '/' })
  } catch {
    return null
  }
}

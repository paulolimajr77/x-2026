// Cabeçalhos de segurança (1.32-B). A CSP vai SÓ COMO RELATÓRIO nesta etapa: o navegador avisa o
// /api/csp-report do que bloquearia, sem bloquear. Passa a valer de verdade na E.2, depois de 7
// dias de produção sem relatório inesperado. O nonce muda a cada pedido, por isso a CSP sai do
// proxy (proxy.ts); o Next lê o nonce do cabeçalho do pedido (inclusive o Report-Only) e o põe
// nos scripts dele. A Permissions-Policy é fixa e vai em toda resposta (next.config.ts).

export const CSP_HEADER = 'Content-Security-Policy-Report-Only'
export const NONCE_HEADER = 'x-nonce'
export const CSP_REPORT_PATH = '/api/csp-report'

// Microfone só para o próprio site (o ditado do prontuário, 3.6); o resto fechado. A 3.9 revê a
// câmera, se for usar foto.
export const PERMISSIONS_POLICY = 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()'

/** Nonce novo (base64 de 16 bytes aleatórios). */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

/**
 * Origem do WebSocket do Realtime, só quando o Supabase fica fora da origem do app (CI e dev). Em
 * produção é a mesma e 'self' já a cobre. Endereço vazio ou inválido não acrescenta nada.
 */
function realtimeOrigin(supabaseUrl: string | undefined, appUrl: string | undefined): string {
  try {
    const supabase = new URL(supabaseUrl ?? '')
    if (!['http:', 'https:'].includes(supabase.protocol)) return ''
    if (!/^([a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(supabase.hostname)) return ''
    if (appUrl && new URL(appUrl).origin === supabase.origin) return ''
    return ` ${supabase.protocol === 'https:' ? 'wss' : 'ws'}://${supabase.host}`
  } catch {
    return ''
  }
}

/** Política com o nonce do pedido. `dev`: o React usa eval só em desenvolvimento. */
export function buildCsp(
  nonce: string,
  options: { dev?: boolean; appUrl?: string; supabaseUrl?: string } = {},
): string {
  const script = `'self' 'nonce-${nonce}' 'strict-dynamic'${options.dev ? " 'unsafe-eval'" : ''}`
  return [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // O aviso do navegador (service worker, 2.4n) e o som da clínica (blob, PR B).
    "worker-src 'self'",
    "media-src 'self' blob:",
    `connect-src 'self'${realtimeOrigin(options.supabaseUrl, options.appUrl)}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    `report-uri ${CSP_REPORT_PATH}`,
  ].join('; ')
}

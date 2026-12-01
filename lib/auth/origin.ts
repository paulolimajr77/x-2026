// SÓ SERVIDOR. Origem canônica do site, vinda da configuração (SITE_URL, ou NEXT_PUBLIC_SITE_URL).
// Nunca de cabeçalho da requisição (x-forwarded-host/host podem ser forjados e desviar o retorno
// do login). Sem configuração, só em desenvolvimento cai em http://localhost:3000.
import 'server-only'

export function canonicalOrigin(): string {
  const configured = process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL
  if (!configured) {
    if (process.env.NODE_ENV === 'production') throw new Error('SITE_URL não configurado')
    return 'http://localhost:3000'
  }
  return new URL(configured).origin
}

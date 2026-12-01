// Validação do parâmetro `next` (para onde voltar depois do login). Evita open redirect:
// só caminho relativo da própria aplicação. Qualquer dúvida vira '/'.
const PLACEHOLDER_ORIGIN = 'http://clinic.invalid'

export function safeNextPath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return '/'
  // Precisa começar com UMA barra (nada de '//host', '/\host', 'http:', 'javascript:').
  if (!value.startsWith('/') || value.startsWith('//')) return '/'
  // Barra invertida e caracteres de controle (inclusive codificados) ficam de fora.
  let decoded: string
  try {
    decoded = decodeURIComponent(value)
  } catch {
    return '/'
  }
  if (/[\\\u0000-\u001f\u007f]/.test(value) || /[\\\u0000-\u001f\u007f]/.test(decoded)) return '/'

  let url: URL
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN)
  } catch {
    return '/'
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) return '/'
  // Não volta para as telas de entrada (evita laço).
  if (url.pathname === '/login' || url.pathname.startsWith('/auth/')) return '/'
  const out = `${url.pathname}${url.search}${url.hash}`
  // Depois de normalizar (ex.: '/.//evil.example' vira '//evil.example') ainda tem de
  // começar com UMA barra (a barra invertida já foi recusada acima).
  if (!out.startsWith('/') || out.startsWith('//')) return '/'
  return out
}

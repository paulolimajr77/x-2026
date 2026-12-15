// Assinatura do atendente no texto que vai ao canal (porte de lib/messaging/assinatura.ts do
// Deskcomm). Puro. O histórico (messages.message_text) guarda sem ela.

/** `*` e quebra de linha desmontariam a linha `*Nome*`. */
function signatureLine(name: string | null | undefined): string | null {
  const words = (name ?? '').replaceAll('*', ' ').split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  // Só a primeira letra: title-case rebaixaria o resto do que a pessoa escreveu.
  return `*${words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}*\n`
}

export function signText(name: string | null | undefined, text: string): string {
  const line = signatureLine(name)
  return !line || !text || text.startsWith(line) ? text : line + text
}

// Envio de arquivo de material (porte de lib/api/corpo-com-teto.ts e de `resolverExtensao` do
// Deskcomm). Puro e sem servidor: a rota (app/api/knowledge/upload) e os testes usam isto.

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
/** Folga para o envelope multipart e os campos de texto, como no Deskcomm. */
export const BODY_SLACK_BYTES = 1024 * 1024

export type UploadExt = 'pdf' | 'md' | 'csv' | 'txt'

const EXTENSIONS: readonly UploadExt[] = ['pdf', 'md', 'csv', 'txt']

/**
 * Só a extensão do NOME decide (o `type` que o navegador manda nunca). `arquivo.pdf.exe` é `.exe`;
 * Excel tem recusa própria porque a saída é "salvar como CSV".
 */
export function resolveExtension(
  fileName: string,
): { ext: UploadExt } | { error: 'excel' | 'unsupported' } {
  const dot = fileName.lastIndexOf('.')
  const ext = dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase()
  const known = EXTENSIONS.find((candidate) => candidate === ext)
  if (known) return { ext: known }
  return { error: ext === 'xlsx' || ext === 'xls' ? 'excel' : 'unsupported' }
}

/** O último pedaço do nome (sem caminho), em até 255 caracteres (o banco conta caracteres). */
export function cleanFileName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? ''
  return [...last].slice(0, 255).join('')
}

export type BodyResult =
  { ok: true; body: Response } | { ok: false; error: 'too_big' | 'bad_length' | 'unreadable' }

/**
 * Lê o corpo sem nunca guardar mais que `limit` bytes na memória. Conferir só o `content-length`
 * não basta: o envio em partes não declara tamanho e o corpo inteiro seria lido antes de alguém
 * olhar o arquivo. Aqui o cabeçalho declarado acima do teto recusa sem ler um byte; sem cabeçalho
 * vale a contagem, e o stream é cortado no primeiro byte além do limite (o declarado, quando há:
 * corpo maior que o próprio cabeçalho é malformado).
 */
export async function readBodyWithLimit(req: Request, limit: number): Promise<BodyResult> {
  const declared = req.headers.get('content-length')
  let max = limit
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim())) return { ok: false, error: 'bad_length' }
    max = Number(declared.trim())
    if (max > limit) return { ok: false, error: 'too_big' }
  }

  const parts: Uint8Array[] = []
  let read = 0
  if (req.body) {
    const reader = req.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        read += value.byteLength
        if (read > max) {
          await reader.cancel().catch(() => undefined)
          return { ok: false, error: 'too_big' }
        }
        parts.push(value)
      }
    } catch {
      return { ok: false, error: 'unreadable' }
    }
  }

  const bytes = new Uint8Array(read)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.byteLength
  }
  const type = req.headers.get('content-type')
  return { ok: true, body: new Response(bytes, { headers: type ? { 'content-type': type } : {} }) }
}

// O arquivo do som da clínica: tipo conferido pelos BYTES (nunca pelo nome nem pelo tipo que o
// navegador diz), teto de 1 MB e o caminho no Storage montado aqui, no servidor. Porte de
// lib/notifications/sons-da-org.ts do Deskcomm, só o som de "pessoa". Puro: serve à rota e aos testes.

export const MAX_SOUND_BYTES = 1024 * 1024
export const SOUND_BUCKET = 'org-sounds'

export type SoundType = {
  ext: 'mp3' | 'ogg' | 'wav'
  mime: 'audio/mpeg' | 'audio/ogg' | 'audio/wav'
}

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  bytes.length >= at + text.length && [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0))

const contains = (bytes: Uint8Array, text: string, from: number, to: number) => {
  for (let i = from; i <= Math.min(to, bytes.length - text.length); i += 1)
    if (ascii(bytes, i, text)) return true
  return false
}

export function detectSoundType(bytes: Uint8Array): SoundType | null {
  if (bytes.length < 12) return null
  // MP3: marca ID3, ou direto no quadro (11 bits de sincronia, versão e camada válidas).
  if (ascii(bytes, 0, 'ID3')) return { ext: 'mp3', mime: 'audio/mpeg' }
  const [b0, b1] = [bytes[0]!, bytes[1]!]
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0 && ((b1 >> 3) & 3) !== 1 && ((b1 >> 1) & 3) !== 0)
    return { ext: 'mp3', mime: 'audio/mpeg' }
  // OGG de áudio: a primeira página traz Vorbis ou Opus (OGG de vídeo, não).
  if (
    ascii(bytes, 0, 'OggS') &&
    (contains(bytes, 'vorbis', 28, 96) || contains(bytes, 'OpusHead', 28, 96))
  )
    return { ext: 'ogg', mime: 'audio/ogg' }
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WAVE')) return { ext: 'wav', mime: 'audio/wav' }
  return null
}

const FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|ogg|wav)$/

/** `<clínica>/<uuid>.<ext>`. O nome do arquivo de fora nunca entra no caminho. */
export const soundPathFor = (orgId: string, ext: SoundType['ext']) =>
  `${orgId}/${crypto.randomUUID()}.${ext}`

/** A clínica é a da sessão, nunca a do texto: um caminho de outra clínica nem chega ao Storage. */
export function isOwnSoundPath(orgId: string, path: string): boolean {
  const [org, name, ...rest] = path.split('/')
  return org === orgId && rest.length === 0 && FILE_NAME.test(name ?? '')
}

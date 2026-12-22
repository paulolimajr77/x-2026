// 2.4n PR B: o arquivo do som da clínica: o tipo se confere pelos BYTES (nunca pelo nome nem pelo
// tipo que o navegador diz), e o caminho no Storage é montado pelo servidor, nunca vem de fora.
import { describe, expect, it } from 'vitest'
import {
  MAX_SOUND_BYTES,
  detectSoundType,
  isOwnSoundPath,
  soundPathFor,
} from '@/lib/notifications/sound-file'

const bytes = (...values: (number | string)[]) =>
  Uint8Array.from(
    values.flatMap((v) => (typeof v === 'string' ? [...v].map((c) => c.charCodeAt(0)) : [v])),
  )
const pad = (head: Uint8Array, total = 64) => {
  const out = new Uint8Array(total)
  out.set(head)
  return out
}

describe('detectSoundType', () => {
  it('MP3 com marca ID3 e MP3 que começa direto no quadro', () => {
    expect(detectSoundType(pad(bytes('ID3', 4, 0)))).toEqual({ ext: 'mp3', mime: 'audio/mpeg' })
    expect(detectSoundType(pad(bytes(0xff, 0xfb, 0x90, 0x00)))).toEqual({
      ext: 'mp3',
      mime: 'audio/mpeg',
    })
  })
  it('OGG de áudio (Vorbis ou Opus)', () => {
    const vorbis = pad(bytes('OggS', 0, 2, ...new Array(22).fill(0), 1, 30, 1, 'vorbis'), 128)
    expect(detectSoundType(vorbis)).toEqual({ ext: 'ogg', mime: 'audio/ogg' })
    const opus = pad(bytes('OggS', 0, 2, ...new Array(22).fill(0), 1, 19, 'OpusHead'), 128)
    expect(detectSoundType(opus)).toEqual({ ext: 'ogg', mime: 'audio/ogg' })
  })
  it('WAV', () => {
    expect(detectSoundType(pad(bytes('RIFF', 36, 0, 0, 0, 'WAVEfmt ')))).toEqual({
      ext: 'wav',
      mime: 'audio/wav',
    })
  })
  it('.mp3 que não é áudio: recusado (PDF, texto, HTML, EXE, vazio, curto)', () => {
    expect(detectSoundType(pad(bytes('%PDF-1.7')))).toBeNull()
    expect(detectSoundType(pad(bytes('<html><script>')))).toBeNull()
    expect(detectSoundType(pad(bytes('MZ')))).toBeNull()
    expect(detectSoundType(new Uint8Array(0))).toBeNull()
    expect(detectSoundType(bytes('ID'))).toBeNull()
  })
  it('RIFF que não é WAVE (AVI) e OGG de vídeo não passam; 0xFF sem quadro válido também não', () => {
    expect(detectSoundType(pad(bytes('RIFF', 0, 0, 0, 0, 'AVI LIST')))).toBeNull()
    expect(
      detectSoundType(pad(bytes('OggS', 0, 2, ...new Array(22).fill(0), 1, 'theora'), 128)),
    ).toBeNull()
    expect(detectSoundType(pad(bytes(0xff, 0xff, 0x00)))).toBeNull()
    expect(detectSoundType(pad(bytes(0xff, 0xe1, 0x00)))).toBeNull()
  })
})

describe('caminho do som no Storage', () => {
  const ORG = 'a6510000-0000-4000-8000-00000000000a'
  const OTHER = 'b6510000-0000-4000-8000-00000000000b'
  it('<clínica>/<uuid>.<ext>, montado aqui: o nome do arquivo de fora nunca entra', () => {
    const path = soundPathFor(ORG, 'mp3')
    expect(path).toMatch(new RegExp(`^${ORG}/[0-9a-f-]{36}\\.mp3$`))
    expect(soundPathFor(ORG, 'mp3')).not.toBe(path)
  })
  it('só o caminho da própria clínica é da clínica', () => {
    expect(isOwnSoundPath(ORG, soundPathFor(ORG, 'ogg'))).toBe(true)
    expect(isOwnSoundPath(ORG, soundPathFor(OTHER, 'ogg'))).toBe(false)
    expect(isOwnSoundPath(ORG, `${ORG}/../${OTHER}/x.mp3`)).toBe(false)
    expect(isOwnSoundPath(ORG, `${ORG}/11111111-1111-4111-8111-111111111111.exe`)).toBe(false)
    expect(isOwnSoundPath(ORG, `${ORG}/a/11111111-1111-4111-8111-111111111111.mp3`)).toBe(false)
  })
  it('o teto é 1 MB, o do bucket', () => expect(MAX_SOUND_BYTES).toBe(1024 * 1024))
})

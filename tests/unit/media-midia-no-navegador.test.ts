/**
 * A regra do link de mídia que vai ao navegador (`midia-no-navegador.ts`):
 * tipo da lista curta abre na aba; qualquer outro sai como download.
 *
 */
import { describe, expect, it } from 'vitest'

import { cabecalhosDoArquivo, exibivelEmLinha } from '@/lib/messaging/media/midia-no-navegador'

describe('exibivelEmLinha', () => {
  it.each([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    'audio/ogg; codecs=opus',
    'audio/mpeg',
    'video/mp4',
    'video/webm; codecs=vp9',
    ' IMAGE/PNG ',
    'Audio/OGG;Codecs=opus',
  ])('%j abre na aba', (mime) => {
    expect(exibivelEmLinha(mime)).toBe(true)
  })

  it.each([
    'image/svg+xml',
    'application/xml',
    'text/xml',
    'application/xhtml+xml',
    'text/html',
    'text/plain',
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'audio/ogg,image/png',
    'audio/ogg;codecs=opus,image/png',
    'video/mp4 , image/png',
    'image/png,',
    'audio/ogg image/png',
    'audio/ogg\nimage/png',
    'audio/desconhecido',
    'video/desconhecido',
    '',
    null,
    undefined,
  ])('%j é baixado', (mime) => {
    expect(exibivelEmLinha(mime)).toBe(false)
  })

  it('o cabeçalho leva o tipo canônico; fora da lista, como anexo', () => {
    expect(cabecalhosDoArquivo('APPLICATION/PDF')).toEqual({ 'Content-Type': 'application/pdf' })
    expect(cabecalhosDoArquivo('audio/ogg; codecs=opus')).toEqual({
      'Content-Type': 'audio/ogg; codecs=opus',
    })
    expect(cabecalhosDoArquivo('text/html')).toEqual({
      'Content-Type': 'text/html',
      'Content-Disposition': 'attachment',
    })
    expect(cabecalhosDoArquivo('audio/ogg,image/png')).toEqual({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment',
    })
  })
})

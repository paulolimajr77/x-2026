// Chunker do acervo (2.12b). Porte de lib/ai/rag/chunker.test.ts do Deskcomm + casos gerados.
import { fc, test } from '@fast-check/vitest'
import { describe, expect, it } from 'vitest'
import { chunkText, contentHash } from '@/lib/knowledge/chunker'

const LF = [
  '# Catálogo',
  'Instruções gerais para o atendimento.',
  '',
  '## Curso A',
  '- Valor: R$ 100,00',
  '- Duração: 6 meses',
  '',
  '## Curso B',
  '- Valor: R$ 200,00',
].join('\n')

describe('chunkText — quebra de linha do Windows (CRLF)', () => {
  it('divide um texto CRLF exatamente como o mesmo texto em LF', () => {
    const crlf = LF.replace(/\n/g, '\r\n')
    expect(chunkText(crlf, { maxChars: 60, overlapChars: 10 })).toEqual(
      chunkText(LF, { maxChars: 60, overlapChars: 10 }),
    )
  })

  it('separa os parágrafos de um texto CRLF e não deixa \\r nos trechos', () => {
    const chunks = chunkText('Primeiro.\r\n\r\nSegundo.\r\n\r\nTerceiro.')
    expect(chunks).toHaveLength(3)
    expect(chunks[2]?.endsWith('\nTerceiro.')).toBe(true)
    for (const chunk of chunks) expect(chunk).not.toContain('\r')
  })
})

describe('chunkText — nenhum trecho passa do tamanho pedido', () => {
  const maxChars = 1600
  const overlapChars = 200
  // ~40 mil caracteres sem nenhum ". ": o caso da lista separada por ";".
  const noPeriod = Array.from({ length: 1500 }, (_, i) => `disciplina ${i} (60h)`).join('; ')

  it('corta um parágrafo sem ponto final em pedaços que cabem no limite', () => {
    const chunks = chunkText(noPeriod, { maxChars, overlapChars })
    expect(chunks.length).toBeGreaterThan(20)
    for (const chunk of chunks)
      expect(chunk.length).toBeLessThanOrEqual(maxChars + overlapChars + 1)
  })

  it('não perde nem embaralha texto ao cortar', () => {
    const chunks = chunkText(noPeriod, { maxChars, overlapChars })
    // Sem a sobreposição (o começo de cada trecho até o "\n" que o chunker põe depois dela; este
    // texto não tem outra quebra de linha) os trechos recompõem o texto, palavra por palavra.
    const withoutOverlap = chunks.map((c, i) => (i === 0 ? c : c.slice(c.indexOf('\n') + 1)))
    expect(withoutOverlap.join(' ').split(/\s+/)).toEqual(noPeriod.split(/\s+/))
  })

  it('corta até palavra maior que o limite (sem espaço nenhum)', () => {
    const chunks = chunkText('x'.repeat(5000), { maxChars: 1000, overlapChars })
    expect(chunks).toHaveLength(5)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(1000 + overlapChars + 1)
  })

  it('parágrafo de 50 mil caracteres sem ponto nem espaço também respeita o limite', () => {
    const chunks = chunkText('a'.repeat(50_000), { maxChars: 1500, overlapChars })
    expect(chunks.length).toBeGreaterThan(30)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(1500 + overlapChars + 1)
  })
})

describe('chunkText — emoji', () => {
  // Achado do caso gerado: cortar palavra longa no meio de um par substituto deixava meia letra,
  // que o Postgres recusa ("invalid unicode") e derrubava o lote inteiro.
  it('não parte emoji ao cortar palavra maior que o limite', () => {
    const chunks = chunkText('😀'.repeat(40), { maxChars: 15, overlapChars: 5 })
    expect(chunks.length).toBeGreaterThan(3)
    for (const chunk of chunks) expect(chunk.isWellFormed()).toBe(true)
  })
})

describe('chunkText — texto vazio ou esquisito', () => {
  it.each(['', '   ', '\n\n\n', '\r\n\r\n'])('%j não gera trecho', (text) => {
    expect(chunkText(text)).toEqual([])
  })

  it('texto curto é um trecho só, sem sobreposição', () => {
    expect(chunkText('Estacionamento gratuito.')).toEqual(['Estacionamento gratuito.'])
  })

  it('a sobreposição do trecho seguinte é o fim do anterior', () => {
    const chunks = chunkText('AAAA BBBB\n\nCCCC DDDD', { maxChars: 9, overlapChars: 4 })
    expect(chunks).toEqual(['AAAA BBBB', 'BBBB\nCCCC DDDD'])
  })
})

describe('contentHash', () => {
  it('é estável e muda com o conteúdo', () => {
    expect(contentHash('a')).toBe(contentHash('a'))
    expect(contentHash('a')).not.toBe(contentHash('b'))
    expect(contentHash('a')).toMatch(/^[0-9a-f]{64}$/)
  })
})

// Casos gerados (plano, "E se der errado?"): o limite vale para qualquer texto.
const compact = (s: string) => s.replace(/[\s.]/g, '')
const text = fc.string({ unit: 'binary', maxLength: 400 })

describe('chunkText — qualquer texto', () => {
  test.prop([text, fc.integer({ min: 5, max: 80 }), fc.integer({ min: 0, max: 30 })])(
    'nenhum trecho passa de maxChars + sobreposição e nenhum é vazio',
    (t, maxChars, overlapChars) => {
      for (const chunk of chunkText(t, { maxChars, overlapChars })) {
        expect(chunk.length).toBeGreaterThan(0)
        expect(chunk.length).toBeLessThanOrEqual(maxChars + overlapChars + 1)
      }
    },
  )

  // O ponto que separa duas frases some quando elas caem em trechos diferentes, e o espaço é
  // normalizado: a comparação ignora os dois.
  test.prop([text, fc.integer({ min: 5, max: 80 })])(
    'sem a sobreposição, o texto volta inteiro e na ordem',
    (t, maxChars) => {
      const chunks = chunkText(t, { maxChars, overlapChars: 0 })
      expect(compact(chunks.join(''))).toBe(compact(t))
    },
  )
})

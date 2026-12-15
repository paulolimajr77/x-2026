// Bytes → texto do acervo (2.12b). Porte dos casos de lib/csv/texto do Deskcomm (#483 e #531).
import { describe, expect, it } from 'vitest'
import { decodeTextBytes, parseCsv } from '@/lib/knowledge/text'

const bytes = (text: string) => new TextEncoder().encode(text)
// "Ação clínica" em Windows-1252: Bloco de Notas e Excel em português.
const cp1252 = Uint8Array.from([
  0x41, 0xe7, 0xe3, 0x6f, 0x20, 0x63, 0x6c, 0xed, 0x6e, 0x69, 0x63, 0x61,
])

describe('decodeTextBytes', () => {
  it('UTF-8 válido sai como está, sem o BOM', () => {
    expect(decodeTextBytes(bytes('\uFEFFAção clínica'))).toEqual({ text: 'Ação clínica' })
  })

  it('Windows-1252 vira texto legível, não mojibake', () => {
    expect(decodeTextBytes(cp1252)).toEqual({ text: 'Ação clínica' })
  })

  it('um byte solto num UTF-8 grande não joga o arquivo inteiro para o Windows-1252', () => {
    const body = bytes('Ação clínica. '.repeat(500))
    const dirty = Uint8Array.from([...body.slice(0, 3000), 0x92, ...body.slice(3000)])
    const decoded = decodeTextBytes(dirty)
    expect('text' in decoded && decoded.text.startsWith('Ação clínica.')).toBe(true)
  })

  it('arquivo binário (xlsx renomeado) é recusado em vez de virar texto de aparência plausível', () => {
    const zip = Uint8Array.from([
      0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0xe7, 0xe3, 0x01, 0x02,
    ])
    expect(decodeTextBytes(zip)).toEqual({ binary: true })
  })

  it('arquivo vazio é texto vazio, não binário', () => {
    expect(decodeTextBytes(new Uint8Array())).toEqual({ text: '' })
  })
})

describe('parseCsv', () => {
  it('lê ponto e vírgula do Excel em português, com aspas e vírgula dentro do campo', () => {
    expect(parseCsv('nome;preço\r\n"Silva, Maria";"R$ 10,00"\r\nAna;5')).toEqual([
      ['nome', 'preço'],
      ['Silva, Maria', 'R$ 10,00'],
      ['Ana', '5'],
    ])
  })

  it('aspa escapada, quebra de linha dentro das aspas e última linha sem quebra', () => {
    expect(parseCsv('a,b\n"diz ""oi""","linha 1\nlinha 2"\nx,y')).toEqual([
      ['a', 'b'],
      ['diz "oi"', 'linha 1\nlinha 2'],
      ['x', 'y'],
    ])
  })

  it('tabulação e BOM; linha em branco some', () => {
    expect(parseCsv('\uFEFFa\tb\n\n1\t2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('CSV de uma coluna só', () => {
    expect(parseCsv('nome\nAna\nBia')).toEqual([['nome'], ['Ana'], ['Bia']])
  })
})

// Extração de texto do acervo (2.12b): PDF, Markdown, texto e CSV, e o que cada um recusa.
import { describe, expect, it } from 'vitest'
import {
  CSV_MAX_DATA_ROWS,
  ExtractError,
  extractText,
  MAX_TEXT_CHARS,
  type ExtractErrorCode,
} from '@/lib/knowledge/extract'
import { makePdf } from './helpers/pdf'

const bytes = (text: string) => new TextEncoder().encode(text)
const code = async (promise: Promise<unknown>): Promise<ExtractErrorCode | 'ok'> =>
  promise.then(
    () => 'ok' as const,
    (error: unknown) => (error instanceof ExtractError ? error.code : ('outro' as never)),
  )

describe('extractText — PDF', () => {
  it('lê o texto das páginas, separadas por linha em branco', async () => {
    const pdf = makePdf([{ text: ['Primeira pagina'] }, { text: ['Segunda pagina'] }])
    expect(await extractText(pdf, 'pdf')).toBe('Primeira pagina\n\nSegunda pagina')
  })

  it('PDF só de imagem vira pdf_sem_texto (conteúdo, não defeito)', async () => {
    expect(await code(extractText(makePdf([{ image: true }]), 'pdf'))).toBe('pdf_sem_texto')
  })

  it('arquivo que não é PDF, mesmo com a extensão .pdf, é recusado', async () => {
    expect(await code(extractText(bytes('isto é só texto'), 'pdf'))).toBe('pdf_failed')
  })

  it('PDF vazio de bytes é recusado sem derrubar o processo', async () => {
    expect(await code(extractText(new Uint8Array(), 'pdf'))).toBe('pdf_failed')
  })

  it('texto acima do teto para de ler e diz que é grande demais', async () => {
    const line = 'x'.repeat(2000)
    const page = { text: Array.from({ length: 40 }, () => line.slice(0, 80)) }
    // ~3.200 caracteres por página: o suficiente para passar do teto de 300 mil.
    const pages = Array.from({ length: Math.ceil(MAX_TEXT_CHARS / 3200) + 5 }, () => page)
    expect(await code(extractText(makePdf(pages), 'pdf'))).toBe('file_too_big')
  }, 60_000)
})

describe('extractText — Markdown e texto', () => {
  it('tira o frontmatter YAML e fica com o corpo', async () => {
    const md = '---\ntags: a, b\n---\n# Título\nCorpo.'
    expect(await extractText(bytes(md), 'md')).toBe('# Título\nCorpo.')
  })

  it('--- no meio do texto é linha horizontal, não frontmatter', async () => {
    expect(await extractText(bytes('Antes\n---\nDepois'), 'md')).toBe('Antes\n---\nDepois')
  })

  it('.md com CRLF mantém o texto e .txt é lido igual', async () => {
    expect(await extractText(bytes('a\r\n\r\nb'), 'txt')).toBe('a\r\n\r\nb')
  })

  it('arquivo binário com extensão .md é recusado', async () => {
    const zip = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x06, 0xe7, 0xe3, 0x01, 0x02])
    expect(await code(extractText(zip, 'md'))).toBe('file_not_text')
  })

  it('arquivo vazio ou só espaço é file_empty', async () => {
    expect(await code(extractText(bytes(''), 'txt'))).toBe('file_empty')
    expect(await code(extractText(bytes('  \n\n '), 'md'))).toBe('file_empty')
  })

  it('só o frontmatter, sem corpo, é file_empty', async () => {
    expect(await code(extractText(bytes('---\na: b\n---\n'), 'md'))).toBe('file_empty')
  })

  it('texto com mais de 300.000 caracteres é recusado, e no teto exato passa', async () => {
    expect(await code(extractText(bytes('a'.repeat(MAX_TEXT_CHARS + 1)), 'txt'))).toBe(
      'file_too_big',
    )
    expect(await code(extractText(bytes('a'.repeat(MAX_TEXT_CHARS)), 'txt'))).toBe('ok')
  })
})

describe('extractText — CSV', () => {
  it('cada linha vira um bloco "Coluna: valor", pulando campo vazio e coluna sem nome', async () => {
    const csv = 'serviço;preço;\nLimpeza;"R$ 80,00";x\nClareamento;;y\n'
    expect(await extractText(bytes(csv), 'csv')).toBe(
      'serviço: Limpeza\npreço: R$ 80,00\n\nserviço: Clareamento',
    )
  })

  it('CSV de uma coluna só também funciona', async () => {
    expect(await extractText(bytes('pergunta\nOnde estaciono?\nTem wifi?'), 'csv')).toBe(
      'pergunta: Onde estaciono?\n\npergunta: Tem wifi?',
    )
  })

  it('só cabeçalho, planilha vazia e linhas sem conteúdo são csv_invalid', async () => {
    expect(await code(extractText(bytes('a,b\n'), 'csv'))).toBe('csv_invalid')
    expect(await code(extractText(bytes('a,b\n,\n , \n'), 'csv'))).toBe('csv_invalid')
  })

  it('planilha com linhas demais é csv_too_many_rows', async () => {
    const rows = Array.from({ length: CSV_MAX_DATA_ROWS + 1 }, (_, i) => `linha ${i}`).join('\n')
    expect(await code(extractText(bytes(`nome\n${rows}`), 'csv'))).toBe('csv_too_many_rows')
  })

  it('cabeçalho enorme repetido em cada linha estoura o teto (file_too_big)', async () => {
    const header = Array.from({ length: 200 }, (_, i) => `coluna_${i}_${'x'.repeat(40)}`)
    const row = header.map(() => 'v').join(',')
    const csv = `${header.join(',')}\n${Array.from({ length: 1500 }, () => row).join('\n')}`
    expect(await code(extractText(bytes(csv), 'csv'))).toBe('file_too_big')
  })

  it('.xlsx renomeado para .csv é recusado como não-texto', async () => {
    const zip = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x06, 0xe7, 0xe3, 0x01, 0x02])
    expect(await code(extractText(zip, 'csv'))).toBe('file_not_text')
  })

  it('CSV em Windows-1252 (Excel em português) sai com os acentos certos', async () => {
    // "serviço;preço\nAção;1" em cp1252
    const cp = Uint8Array.from([
      0x73, 0x65, 0x72, 0x76, 0x69, 0xe7, 0x6f, 0x3b, 0x70, 0x72, 0x65, 0xe7, 0x6f, 0x0a, 0x41,
      0xe7, 0xe3, 0x6f, 0x3b, 0x31,
    ])
    expect(await extractText(cp, 'csv')).toBe('serviço: Ação\npreço: 1')
  })
})

describe('extractText — tipo desconhecido', () => {
  it.each(['xlsx', 'docx', 'exe', ''])('%j é unsupported_type', async (ext) => {
    expect(await code(extractText(bytes('x'), ext))).toBe('unsupported_type')
  })
})

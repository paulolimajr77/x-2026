// De bytes de arquivo a texto puro (PDF, Markdown, texto, CSV). Porte de lib/ai/rag/extractors/*
// e de lib/ai/rag/ingest/documento.ts do DeskcommCRM. A extensão vem da fonte (conferida no banco
// e na rota de envio), nunca do tipo que o navegador diz.
import { decodeTextBytes, parseCsv } from './text'

/** Códigos estáveis: vão para `knowledge_sources.error_code` e a tela (2.12c) os traduz. */
export type ExtractErrorCode =
  | 'unsupported_type'
  | 'file_not_text'
  | 'file_empty'
  | 'file_too_big'
  | 'pdf_sem_texto'
  | 'pdf_failed'
  | 'csv_invalid'
  | 'csv_too_many_rows'

export class ExtractError extends Error {
  constructor(
    readonly code: ExtractErrorCode,
    /** Causa para o log; nunca vai para a tela. */
    readonly detail?: string,
  ) {
    super(code)
    this.name = 'ExtractError'
  }
}

/** Acima disto o arquivo vira "arquivo grande demais: divida em partes". */
export const MAX_TEXT_CHARS = 300_000
/** Acima disto o material vira milhares de trechos de um envio só: é catálogo, não conhecimento. */
export const CSV_MAX_DATA_ROWS = 2000
const PDF_MAX_PAGES = 1000
const PDF_TIMEOUT_MS = 60_000

/** Markdown e texto: tira o frontmatter YAML (`---`…`---`), que é metadado e não resposta. */
function markdownText(bytes: Uint8Array): string {
  const decoded = decodeTextBytes(bytes)
  if ('binary' in decoded) throw new ExtractError('file_not_text')
  const raw = decoded.text
  if (raw.trimStart().startsWith('---')) {
    const afterOpen = raw.indexOf('---') + 3
    const close = raw.indexOf('\n---', afterOpen)
    if (close !== -1)
      return raw
        .slice(close + 4)
        .replace(/^\n/, '')
        .trim()
  }
  return raw.trim()
}

/**
 * Cada linha de dado vira um bloco "Coluna: valor", separados por linha em branco: o chunker trata
 * o bloco como parágrafo, então cada linha da planilha é uma unidade de busca própria.
 */
function csvText(bytes: Uint8Array): string {
  const decoded = decodeTextBytes(bytes)
  if ('binary' in decoded) throw new ExtractError('file_not_text')
  const [header, ...rows] = parseCsv(decoded.text)
  if (!header) throw new ExtractError('csv_invalid', 'a planilha está vazia')
  if (rows.length === 0) throw new ExtractError('csv_invalid', 'só tem cabeçalho')
  if (rows.length > CSV_MAX_DATA_ROWS) {
    throw new ExtractError('csv_too_many_rows', `${rows.length} linhas de dado`)
  }
  // O cabeçalho se repete em cada linha: o texto pode crescer muito além do arquivo. O total é
  // conferido a cada bloco, para parar antes de montar tudo na memória.
  const blocks: string[] = []
  let total = 0
  for (const row of rows) {
    const block = header
      .flatMap((column, i) => {
        const name = column.trim()
        const value = (row[i] ?? '').trim()
        return name && value ? [`${name}: ${value}`] : []
      })
      .join('\n')
    if (block.length === 0) continue
    total += block.length + 2
    if (total > MAX_TEXT_CHARS) throw new ExtractError('file_too_big')
    blocks.push(block)
  }
  if (blocks.length === 0) throw new ExtractError('csv_invalid', 'nenhuma linha com conteúdo')
  return blocks.join('\n\n')
}

type PdfModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

// Registrado uma vez. O pdfjs carrega o leitor ("worker") por um import dinâmico relativo a ele
// mesmo; dentro do pacote único do worker (dist/worker.mjs, sem node_modules) esse arquivo não
// existe. Com `globalThis.pdfjsWorker` preenchido ele nem tenta.
let pdfModule: Promise<PdfModule> | undefined
function loadPdfjs(): Promise<PdfModule> {
  pdfModule ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
    ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker
    return pdfjs
  })()
  // Falha de carga não fica guardada: a próxima tentativa tenta de novo.
  pdfModule.catch(() => (pdfModule = undefined))
  return pdfModule
}

/**
 * Texto do PDF, página por página, parando ao passar do teto. A quebra de linha vem do `hasEOL` do
 * próprio pdf.js (comparar o Y do item quebraria um "10,00" com sobrescrito em três linhas).
 */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await loadPdfjs()
  // verbosity 0: sem os avisos de fonte padrão no log do worker.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  const timer = setTimeout(() => void task.destroy(), PDF_TIMEOUT_MS)
  try {
    const doc = await task.promise
    if (doc.numPages > PDF_MAX_PAGES)
      throw new ExtractError('file_too_big', `${doc.numPages} páginas`)
    const pages: string[] = []
    let chars = 0
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent()
      const page = content.items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
        .join('')
        .trim()
      if (!page) continue
      chars += page.length
      if (chars > MAX_TEXT_CHARS) throw new ExtractError('file_too_big')
      pages.push(page)
    }
    const text = pages.join('\n\n').trim()
    // Aberto inteiro e sem uma letra selecionável: PDF escaneado. É conteúdo, não defeito.
    if (!text) throw new ExtractError('pdf_sem_texto')
    return text
  } catch (error) {
    if (error instanceof ExtractError) throw error
    throw new ExtractError('pdf_failed', error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timer)
    void task.destroy().catch(() => {})
  }
}

/** Texto puro do arquivo, ou `ExtractError` com um código estável. */
export async function extractText(bytes: Uint8Array, extension: string): Promise<string> {
  let text: string
  switch (extension) {
    case 'pdf':
      text = await pdfText(bytes)
      break
    case 'csv':
      text = csvText(bytes)
      break
    case 'md':
    case 'txt':
      text = markdownText(bytes)
      break
    default:
      throw new ExtractError('unsupported_type', extension)
  }
  if (text.trim().length === 0) throw new ExtractError('file_empty')
  if (text.length > MAX_TEXT_CHARS) throw new ExtractError('file_too_big')
  return text
}

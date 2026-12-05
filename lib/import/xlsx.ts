// SÓ SERVIDOR. Leitor mínimo da primeira planilha de um .xlsx. Um processo atende todas as
// clínicas: o arquivo recebido não é entregue a uma biblioteca que monta a pasta inteira na
// memória (mesclagem, validação ou coluna em "toda a planilha" viram bilhões de células). Aqui
// só são abertas as partes necessárias, com teto nos bytes que realmente saem, e o XML é lido
// em sequência, guardando apenas o texto das células com valor.
import { posix } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { SaxesParser } from 'saxes'
import { MAX_CELL_CHARS, MAX_COLUMNS, MAX_ROWS } from './limits'

export type ImportFileCode =
  'file_too_large' | 'too_many_rows' | 'invalid_file' | 'missing_columns' | 'empty_file'

export class ImportFileError extends Error {
  constructor(readonly code: ImportFileCode) {
    super(code)
    this.name = 'ImportFileError'
  }
}

export type Line = { line: number; cells: string[] }

// 3000 pacientes com todas as colunas ficam bem abaixo disto.
const MAX_UNZIPPED_BYTES = 12 * 1024 * 1024
// O que torna o XML caro de ler (um arquivo de 30 KB chegava a derrubar o processo): conta-se
// antes de interpretar.
const MAX_XML_COSTLY: [char: string, max: number][] = [
  ['<', 1_200_000],
  ['&', 200_000],
  ['\r', 100_000],
]
const MAX_SHEETS = 1_000
const MAX_ZIP_ENTRIES = 200
const MAX_XML_DEPTH = 64
const MAX_XML_ATTRIBUTES = 100
// Elementos <row> e <c> aceitos, com ou sem valor (planilhas formatadas têm muitos vazios). As
// linhas com valor têm teto próprio, bem menor.
const MAX_SHEET_ROWS = 200_000
const MAX_SHEET_CELLS = 1_000_000
const MAX_SHARED_STRINGS = 500_000
const MAX_STYLES = 65_536
// Maior código de formato que o Excel grava.
const MAX_FORMAT_CHARS = 255
const MAX_SHARED_CHARS = 10_000_000

const invalid = () => new ImportFileError('invalid_file')
const tooMany = () => new ImportFileError('too_many_rows')

/**
 * Índice do zip, aceitando só o formato simples (sem ZIP64, sem discos, sem sobras). Devolve o
 * leitor de uma parte: o teto vale para a soma do que é descomprimido de verdade, nunca para o
 * tamanho que o cabeçalho declara.
 */
function openZip(data: Uint8Array): (name: string) => string {
  const zip = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0 || end + 22 > zip.length) throw invalid()
  const count = zip.readUInt16LE(end + 10)
  const size = zip.readUInt32LE(end + 12)
  let at = zip.readUInt32LE(end + 16)
  if (
    end + 22 + zip.readUInt16LE(end + 20) !== zip.length ||
    zip.readUInt16LE(end + 4) !== 0 ||
    zip.readUInt16LE(end + 6) !== 0 ||
    zip.readUInt16LE(end + 8) !== count ||
    count > MAX_ZIP_ENTRIES ||
    at + size !== end ||
    // Localizador do ZIP64 logo antes do fim.
    (end >= 20 && zip.readUInt32LE(end - 20) === 0x07064b50)
  ) {
    throw invalid()
  }
  const parts = new Map<string, { method: number; body: Buffer }>()
  try {
    while (at < end) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw invalid()
      const method = zip.readUInt16LE(at + 10)
      const packed = zip.readUInt32LE(at + 20)
      const local = zip.readUInt32LE(at + 42)
      if (zip.readUInt32LE(local) !== 0x04034b50) throw invalid()
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      if (from + packed > zip.length) throw invalid()
      const next = at + 46 + zip.readUInt16LE(at + 28)
      const name = zip.toString('utf8', at + 46, next)
      if (parts.has(name)) throw invalid()
      parts.set(name, { method, body: zip.subarray(from, from + packed) })
      at = next + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    }
  } catch {
    throw invalid()
  }
  if (at !== end || parts.size !== count) throw invalid()

  let left = MAX_UNZIPPED_BYTES
  return (name) => {
    const part = parts.get(name)
    if (!part || (part.method !== 0 && part.method !== 8)) throw invalid()
    try {
      const out =
        part.method === 0 ? part.body : inflateRawSync(part.body, { maxOutputLength: left + 1 })
      left -= out.length
      if (left < 0) throw invalid()
      return new TextDecoder('utf-8', { fatal: true }).decode(out)
    } catch {
      throw invalid()
    }
  }
}

type Attributes = Record<string, string>
type Handlers = {
  open?: (name: string, attributes: Attributes, path: string[]) => void
  text?: (chunk: string, path: string[]) => void
  close?: (name: string) => void
}

const localName = (name: string) => name.slice(name.indexOf(':') + 1)

/** Lê o XML em sequência. `path` são os nomes (sem prefixo de namespace) abertos até ali. */
function readXml(xml: string, handlers: Handlers): void {
  const parser = new SaxesParser()
  const path: string[] = []
  let attributes = 0
  parser.on('opentagstart', () => {
    attributes = 0
  })
  parser.on('attribute', () => {
    if (++attributes > MAX_XML_ATTRIBUTES) throw invalid()
  })
  parser.on('opentag', (tag) => {
    if (path.length >= MAX_XML_DEPTH) throw invalid()
    const name = localName(tag.name)
    path.push(name)
    handlers.open?.(name, tag.attributes as Attributes, path)
  })
  parser.on('closetag', (tag) => {
    path.pop()
    handlers.close?.(localName(tag.name))
  })
  const text = (chunk: string) => handlers.text?.(chunk, path)
  parser.on('text', text)
  parser.on('cdata', text)
  for (const [char, max] of MAX_XML_COSTLY) {
    let found = 0
    for (let at = xml.indexOf(char); at >= 0; at = xml.indexOf(char, at + 1))
      if (++found > max) throw invalid()
  }
  try {
    parser.write(xml).close()
  } catch (error) {
    throw error instanceof ImportFileError ? error : invalid()
  }
}

const append = (to: string, chunk: string) =>
  to.length >= MAX_CELL_CHARS ? to : (to + chunk).slice(0, MAX_CELL_CHARS)

/** O formato grava certos caracteres como _xHHHH_ (a quebra de linha vira _x000D_). */
const unescapeText = (text: string) =>
  text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))

/** Texto de <si> ou <is>: os <t>, sem a leitura fonética (<rPh>). */
const isText = (path: string[]) => path.at(-1) === 't' && !path.includes('rPh')

function readWorkbook(read: (name: string) => string) {
  const sheetIds: string[] = []
  let date1904 = false
  readXml(read('xl/workbook.xml'), {
    open(name, attributes, path) {
      if (name === 'workbookPr') date1904 = /^(1|true)$/.test(attributes.date1904 ?? '')
      if (name === 'sheet' && path.at(-2) === 'sheets') {
        const key = Object.keys(attributes).find((k) => k.endsWith(':id'))
        if (key && sheetIds.push(attributes[key]) > MAX_SHEETS) throw invalid()
      }
    },
  })
  const targets = new Map<string, { kind: string; part: string }>()
  readXml(read('xl/_rels/workbook.xml.rels'), {
    open(name, { Id, Type, Target }) {
      if (name !== 'Relationship' || !Id || !Type || !Target) return
      const part = Target.startsWith('/') ? Target.slice(1) : posix.join('xl', Target)
      targets.set(Id, { kind: localName(Type.slice(Type.lastIndexOf('/') + 1)), part })
      if (targets.size > MAX_SHEETS) throw invalid()
    },
  })
  const sheet = sheetIds.map((id) => targets.get(id)).find((t) => t?.kind === 'worksheet')
  if (!sheet) throw invalid()
  const of = (kind: string) => [...targets.values()].find((t) => t.kind === kind)?.part
  return { date1904, sheet: sheet.part, shared: of('sharedStrings'), styles: of('styles') }
}

function readSharedStrings(xml: string): string[] {
  const strings: string[] = []
  let current = ''
  let total = 0
  readXml(xml, {
    open(name) {
      if (name === 'si') current = ''
    },
    text(chunk, path) {
      if (!isText(path) || !path.includes('si')) return
      total += chunk.length
      if (total > MAX_SHARED_CHARS) throw invalid()
      current = append(current, chunk)
    },
    close(name) {
      if (name !== 'si') return
      if (strings.length === MAX_SHARED_STRINGS) throw invalid()
      strings.push(unescapeText(current))
    },
  })
  return strings
}

// Formatos de data que o Excel já traz (sem código gravado no arquivo).
const isBuiltInDate = (id: number) =>
  (id >= 14 && id <= 22) ||
  (id >= 27 && id <= 36) ||
  (id >= 45 && id <= 47) ||
  (id >= 50 && id <= 58)

/**
 * Código de formato é de data quando sobram letras de data fora de textos e marcações. Texto ou
 * marcação sem fechamento vai até o fim, para a expressão não voltar atrás.
 */
const isDateCode = (code: string) =>
  /[ymdhs]/i.test(code.slice(0, MAX_FORMAT_CHARS).replace(/"[^"]*"?|\[[^\]]*\]?|[\\_*]./g, ''))

/** Para cada estilo de célula (índice do atributo `s`), se o número é uma data. */
function readDateStyles(xml: string): boolean[] {
  // Cada formato é avaliado uma vez só, por mais estilos que o usem.
  const codes = new Map<number, boolean>()
  const formats: number[] = []
  let declared = 0
  readXml(xml, {
    open(name, attributes, path) {
      if (name === 'numFmt' && path.at(-2) === 'numFmts') {
        if (++declared > MAX_STYLES) throw invalid()
        codes.set(Number(attributes.numFmtId), isDateCode(attributes.formatCode ?? ''))
      }
      if (name === 'xf' && path.at(-2) === 'cellXfs') {
        if (formats.length === MAX_STYLES) throw invalid()
        formats.push(Number(attributes.numFmtId))
      }
    },
  })
  return formats.map((id) => codes.get(id) ?? isBuiltInDate(id))
}

function serialDate(serial: number, date1904: boolean): string {
  const days = serial - 25569 + (date1904 ? 1462 : 0)
  const date = new Date(Math.round(days * 86_400_000))
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

/** Número da coluna (a partir de 0) de uma referência como "AB12". */
function columnOf(reference: string): number {
  const letters = /^[A-Z]{1,3}(?=\d)/.exec(reference)?.[0]
  if (!letters) throw invalid()
  return [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1
}

/** Linhas com algum valor da primeira planilha, só com as primeiras `MAX_COLUMNS` colunas. */
export function xlsxLines(data: Uint8Array): Line[] {
  const read = openZip(data)
  const book = readWorkbook(read)
  const strings = book.shared ? readSharedStrings(read(book.shared)) : []
  const dates = book.styles ? readDateStyles(read(book.styles)) : []

  const lines: Line[] = []
  let rows = 0
  let cells = 0
  let line = 0
  let column = -1
  let values: string[] = []
  let type = 'n'
  let style = 0
  let raw = ''

  function cellText(): string {
    if (raw === '') return ''
    if (type === 's') return strings[Number(raw)] ?? ''
    if (type === 'str' || type === 'inlineStr') return unescapeText(raw)
    if (type === 'b') return raw === '1' ? 'true' : 'false'
    if (type === 'd') return raw.slice(0, 10)
    if (type !== 'n') return ''
    const number = Number(raw)
    if (!Number.isFinite(number)) return ''
    return dates[style] ? serialDate(number, book.date1904) : String(number)
  }

  readXml(read(book.sheet), {
    open(name, attributes) {
      if (name === 'row') {
        if (++rows > MAX_SHEET_ROWS) throw tooMany()
        line = attributes.r === undefined ? line + 1 : Number(attributes.r)
        if (!Number.isInteger(line) || line < 1) throw invalid()
        column = -1
        values = []
      } else if (name === 'c') {
        if (++cells > MAX_SHEET_CELLS) throw tooMany()
        column = attributes.r === undefined ? column + 1 : columnOf(attributes.r)
        type = attributes.t ?? 'n'
        style = Number(attributes.s ?? 0)
        raw = ''
      }
    },
    text(chunk, path) {
      if (!path.includes('c')) return
      if (path.at(-1) === 'v' || (isText(path) && path.includes('is'))) raw = append(raw, chunk)
    },
    close(name) {
      if (name === 'c') {
        const value = column < MAX_COLUMNS ? cellText() : ''
        if (value !== '') values[column] = value
        raw = ''
      } else if (name === 'row' && values.length > 0) {
        // Para cedo: não monta uma lista sem fim.
        if (lines.length === MAX_ROWS * 2) throw tooMany()
        lines.push({ line, cells: Array.from(values, (value) => value ?? '') })
        values = []
      }
    },
  })
  return lines
}

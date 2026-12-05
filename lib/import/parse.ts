// SÓ SERVIDOR. Lê a planilha enviada (.csv ou .xlsx). O arquivo é dado não confiável: tamanho
// conferido, tipo decidido pela assinatura, zip medido já descomprimido antes de abrir e número
// de linhas limitado. Fórmulas não são calculadas: vale o resultado gravado no arquivo.
import { inflateRawSync } from 'node:zlib'
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { mapHeaders, type ImportColumn } from './columns'
import { MAX_FILE_BYTES, MAX_ROWS } from './limits'
import type { RawRow } from './validate'

export { MAX_FILE_BYTES, MAX_ROWS }

export type ImportFileCode =
  'file_too_large' | 'too_many_rows' | 'invalid_file' | 'missing_columns' | 'empty_file'

export class ImportFileError extends Error {
  constructor(readonly code: ImportFileCode) {
    super(code)
    this.name = 'ImportFileError'
  }
}

const MAX_UNZIPPED_BYTES = 30 * 1024 * 1024
const MAX_ZIP_ENTRIES = 200
// Caracteres de controle (menos tabulação e quebras) e metades soltas de par: o banco recusa.
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]|\p{Cs}/gu

type Line = { line: number; cells: string[] }

/**
 * Descomprime cada parte do zip com teto somado: um arquivo pequeno que vira gigabytes é
 * recusado antes de chegar ao leitor de planilhas. Zip fora do formato simples é recusado.
 */
export function assertZipWithin(data: Uint8Array, maxBytes: number): void {
  const zip = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const invalid = () => new ImportFileError('invalid_file')
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0 || end + 22 > zip.length) throw invalid()
  const count = zip.readUInt16LE(end + 10)
  const size = zip.readUInt32LE(end + 12)
  let at = zip.readUInt32LE(end + 16)
  if (count > MAX_ZIP_ENTRIES || at + size !== end) throw invalid()
  let total = 0
  let seen = 0
  try {
    for (; at < end; seen++) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw invalid()
      const method = zip.readUInt16LE(at + 10)
      const packed = zip.readUInt32LE(at + 20)
      const local = zip.readUInt32LE(at + 42)
      if (zip.readUInt32LE(local) !== 0x04034b50) throw invalid()
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      if (from + packed > zip.length) throw invalid()
      const body = zip.subarray(from, from + packed)
      if (method === 0) total += body.length
      else if (method === 8) {
        total += inflateRawSync(body, { maxOutputLength: maxBytes - total + 1 }).length
      } else throw invalid()
      if (total > maxBytes) throw invalid()
      at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    }
  } catch {
    throw invalid()
  }
  if (seen !== count) throw invalid()
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  }
  if (typeof value !== 'object') return String(value)
  if ('richText' in value) return value.richText.map((part) => part.text).join('')
  if ('hyperlink' in value) return cellText(value.text)
  if ('formula' in value || 'sharedFormula' in value) return cellText(value.result)
  return ''
}

async function xlsxLines(data: Uint8Array): Promise<Line[]> {
  assertZipWithin(data, MAX_UNZIPPED_BYTES)
  const book = new ExcelJS.Workbook()
  try {
    await book.xlsx.load(Buffer.from(data) as unknown as ExcelJS.Buffer)
  } catch {
    throw new ImportFileError('invalid_file')
  }
  const sheet = book.worksheets[0]
  if (!sheet) throw new ImportFileError('invalid_file')
  const lines: Line[] = []
  let width = 0
  sheet.eachRow((row, line) => {
    // A primeira linha são os títulos; nas outras só interessam as colunas que têm título.
    if (line === 1) width = Math.min(row.cellCount, 100)
    const cells = Array.from({ length: width }, (_, i) => cellText(row.getCell(i + 1).value))
    lines.push({ line, cells })
    // Para cedo: não monta uma lista sem fim.
    if (lines.length > MAX_ROWS * 2) throw new ImportFileError('too_many_rows')
  })
  return lines
}

function csvText(data: Uint8Array): string {
  if (data.includes(0)) throw new ImportFileError('invalid_file')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    // O Excel em português costuma gravar CSV em Windows-1252.
    return new TextDecoder('windows-1252').decode(data)
  }
}

function csvLines(data: Uint8Array): Line[] {
  const text = csvText(data).replace(/^\uFEFF/, '')
  const first = (text.split(/\r?\n/, 1)[0] ?? '').replace(/"[^"]*"/g, '')
  const delimiter = first.split(';').length >= first.split(',').length ? ';' : ','
  const parsed = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: false })
  if (parsed.errors.some((error) => error.type === 'Quotes')) {
    throw new ImportFileError('invalid_file')
  }
  return parsed.data.map((cells, index) => ({ line: index + 1, cells }))
}

export async function parseSheet(data: Uint8Array, fileName: string): Promise<RawRow[]> {
  if (data.byteLength > MAX_FILE_BYTES) throw new ImportFileError('file_too_large')
  const extension = /\.(csv|xlsx)$/i.exec(fileName)?.[1].toLowerCase()
  if (!extension) throw new ImportFileError('invalid_file')
  const zipped = data[0] === 0x50 && data[1] === 0x4b
  if (extension === 'xlsx' && !zipped) throw new ImportFileError('invalid_file')
  const [header, ...body] = zipped ? await xlsxLines(data) : csvLines(data)
  if (!header || header.line !== 1 || header.cells.every((c) => !c.trim())) {
    throw new ImportFileError('empty_file')
  }

  const { columns, missing } = mapHeaders(header.cells.slice(0, 100))
  if (missing.length > 0) throw new ImportFileError('missing_columns')

  const rows: RawRow[] = []
  for (const { line, cells } of body) {
    const values: Partial<Record<ImportColumn, string>> = {}
    columns.forEach((column, i) => {
      if (column) values[column] = (cells[i] ?? '').replace(UNSAFE_CHARS, '').trim()
    })
    if (!Object.values(values).some(Boolean)) continue
    if (rows.length === MAX_ROWS) throw new ImportFileError('too_many_rows')
    rows.push({ line, values })
  }
  if (rows.length === 0) throw new ImportFileError('empty_file')
  return rows
}

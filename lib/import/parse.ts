// SÓ SERVIDOR. Lê a planilha enviada (.csv ou .xlsx). O arquivo é dado não confiável: tamanho
// conferido, tipo decidido pela assinatura, número de linhas limitado e célula cortada antes de
// qualquer tratamento. O .xlsx tem leitor próprio (./xlsx). Fórmulas não são calculadas: vale o
// resultado gravado no arquivo.
import Papa from 'papaparse'
import { mapHeaders, type ImportColumn } from './columns'
import { MAX_CELL_CHARS, MAX_COLUMNS, MAX_FILE_BYTES, MAX_ROWS } from './limits'
import type { RawRow } from './validate'
import { ImportFileError, xlsxLines, type Line } from './xlsx'

export { ImportFileError, MAX_FILE_BYTES, MAX_ROWS }
export type { ImportFileCode } from './xlsx'

// Caracteres de controle (menos tabulação e quebras) e metades soltas de par: o banco recusa.
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]|\p{Cs}/gu

const cut = (cell: string | undefined) => (cell ?? '').slice(0, MAX_CELL_CHARS)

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
  const [header, ...body] = zipped ? xlsxLines(data) : csvLines(data)
  if (!header || header.line !== 1 || header.cells.every((c) => !cut(c).trim())) {
    throw new ImportFileError('empty_file')
  }

  const { columns, missing } = mapHeaders(header.cells.slice(0, MAX_COLUMNS).map(cut))
  if (missing.length > 0) throw new ImportFileError('missing_columns')

  const rows: RawRow[] = []
  for (const { line, cells } of body) {
    const values: Partial<Record<ImportColumn, string>> = {}
    columns.forEach((column, i) => {
      if (column) values[column] = cut(cells[i]).replace(UNSAFE_CHARS, '').trim()
    })
    if (!Object.values(values).some(Boolean)) continue
    if (rows.length === MAX_ROWS) throw new ImportFileError('too_many_rows')
    rows.push({ line, values })
  }
  if (rows.length === 0) throw new ImportFileError('empty_file')
  return rows
}

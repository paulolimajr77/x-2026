// SÓ SERVIDOR. Modelo de planilha para preencher: só a linha dos títulos, no idioma da clínica.
import ExcelJS from 'exceljs'
import { REQUIRED_COLUMNS, TEMPLATE_COLUMNS, type ImportColumn } from './columns'
import { csvField } from './validate'

/** Os 17 títulos, na ordem; os obrigatórios levam asterisco. */
export function templateHeaders(title: (column: ImportColumn) => string): string[] {
  return TEMPLATE_COLUMNS.map((column) =>
    REQUIRED_COLUMNS.includes(column) ? `${title(column)} *` : title(column),
  )
}

/** Com BOM e ";": é como o Excel em português abre sem estragar os acentos. */
export function templateCsv(headers: string[]): string {
  return `\uFEFF${headers.map(csvField).join(';')}\r\n`
}

export async function templateXlsx(headers: string[]): Promise<Uint8Array<ArrayBuffer>> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('1')
  sheet.addRow(headers).font = { bold: true }
  sheet.columns.forEach((column) => {
    column.width = 22
    // Texto: telefone, documento e código postal não perdem zeros nem viram número.
    column.numFmt = '@'
  })
  return new Uint8Array(await book.xlsx.writeBuffer())
}

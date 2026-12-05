// SÓ SERVIDOR. Leitor de CSV de uma passada: o tempo cresce na mesma medida do texto. Entrega uma
// linha por vez, recusa aspas inválidas na primeira ocorrência e tem teto de linhas e de colunas.
import { MAX_CELL_CHARS, MAX_COLUMNS } from './limits'
import { ImportFileError, type Line } from './xlsx'

// Teto de linhas lidas, contando as em branco.
const MAX_CSV_LINES = 50_000

/** ";" ou ",", o que mais aparece na linha de título fora das aspas. */
function delimiterOf(text: string): string {
  const end = text.search(/[\r\n]/)
  const title = (end < 0 ? text : text.slice(0, end)).replace(/"[^"]*"/g, '')
  let balance = 0
  for (const char of title) {
    if (char === ';') balance++
    else if (char === ',') balance--
  }
  return balance >= 0 ? ';' : ','
}

const append = (to: string, text: string, from: number, end: number) =>
  to + text.slice(from, Math.min(end, from + MAX_CELL_CHARS - to.length))

/** Linhas do arquivo, em ordem. Quem lê pode parar a qualquer momento. */
export function* csvLines(text: string): Generator<Line, void> {
  const delimiter = delimiterOf(text)
  const stop = delimiter === ';' ? /[;\r\n]/g : /[,\r\n]/g
  let at = 0
  for (let line = 1; at < text.length; line++) {
    if (line > MAX_CSV_LINES) throw new ImportFileError('too_many_rows')
    const cells: string[] = []
    for (;;) {
      if (cells.length === MAX_COLUMNS) throw new ImportFileError('invalid_file')
      let cell = ''
      if (text[at] === '"') {
        // Entre aspas: "" vale uma aspa; depois da que fecha só cabe separador ou fim de linha.
        for (let from = at + 1; ;) {
          const quote = text.indexOf('"', from)
          if (quote < 0) throw new ImportFileError('invalid_file')
          const escaped = text[quote + 1] === '"'
          cell = append(cell, text, from, escaped ? quote + 1 : quote)
          if (!escaped) {
            at = quote + 1
            break
          }
          from = quote + 2
        }
        if (at < text.length && ![delimiter, '\r', '\n'].includes(text[at])) {
          throw new ImportFileError('invalid_file')
        }
      } else {
        stop.lastIndex = at
        const end = stop.exec(text)?.index ?? text.length
        cell = append(cell, text, at, end)
        at = end
      }
      cells.push(cell)
      if (text[at] !== delimiter) break
      at++
    }
    at += text.startsWith('\r\n', at) ? 2 : 1
    yield { line, cells }
  }
}

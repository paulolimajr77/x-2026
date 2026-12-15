// Bytes de um arquivo de texto viram texto, sem mojibake. Porte de lib/csv/texto.ts do DeskcommCRM
// (decodificarBytesDeTexto e o leitor de CSV): a mesma decisão de charset para .txt, .md e .csv.
// O Excel e o Bloco de Notas em português gravam Windows-1252; UTF-8 com um byte ruim continua UTF-8.

/**
 * A partir de quantos bytes por caractere de substituição (U+FFFD) o arquivo deixa de ser "UTF-8
 * com um byte ruim" e passa a ser "outro charset". Medido no Deskcomm: latin-1 de verdade dá 1 a
 * cada 5 bytes; UTF-8 com um byte solto, 1 a cada 11.392. 100 fica no meio do vale.
 */
const MAX_BYTES_PER_REPLACEMENT = 100

/** Ou o texto saiu legível, ou o arquivo não é texto: não existe terceiro estado. */
export type DecodedBytes = { text: string } | { binary: true }

const withoutBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

export function decodeTextBytes(bytes: Uint8Array): DecodedBytes {
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  const replacements = (utf8.match(/\uFFFD/g) ?? []).length
  if (replacements === 0) return { text: withoutBom(utf8) }
  // Poucas: sujeira pontual num UTF-8. Trocar de decoder estragaria o arquivo para salvar um byte.
  if (bytes.byteLength / replacements > MAX_BYTES_PER_REPLACEMENT) return { text: withoutBom(utf8) }

  const latin = new TextDecoder('windows-1252').decode(bytes)
  // Byte de controle (fora de TAB, CR e LF) não existe em texto de verdade: é um .xlsx renomeado.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(latin)) return { binary: true }
  return { text: withoutBom(latin) }
}

const DELIMITERS = [',', ';', '\t'] as const

/** O delimitador que mais aparece na primeira linha, fora das aspas. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\r|\n/, 1)[0] ?? ''
  let best: string = DELIMITERS[0]
  let bestCount = -1
  for (const delimiter of DELIMITERS) {
    let count = 0
    let quoted = false
    for (const char of firstLine) {
      if (char === '"') quoted = !quoted
      else if (char === delimiter && !quoted) count += 1
    }
    if (count > bestCount) {
      best = delimiter
      bestCount = count
    }
  }
  return best
}

/** CSV RFC 4180: aspas, aspas escapadas, CRLF/CR/LF; o delimitador sai da primeira linha. */
export function parseCsv(raw: string): string[][] {
  const text = raw.replace(/^﻿/, '')
  const delimiter = detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') {
        field += '"'
        i += 1
      } else quoted = false
    } else if (char === '"' && field === '') quoted = true
    else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += char
  }
  // A última linha sem quebra final também entra.
  if (field !== '' || row.length > 0) rows.push([...row, field])
  return rows.filter((cells) => !(cells.length === 1 && cells[0] === ''))
}

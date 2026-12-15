// Divide o texto em trechos para o embedding: parágrafo, depois frase, depois espaço. Porte de
// lib/ai/rag/chunker.ts do DeskcommCRM (mesma regra, 1.500 caracteres e sobreposição de 200).
// Quebra de linha do Windows (CRLF) vira "\n" antes de tudo: sem isso um .md salvo no Bloco de
// Notas virava um parágrafo só. O trecho sem ponto final (lista com ";") é cortado nos espaços:
// sem isso saía um trecho de dezenas de milhares de caracteres e o provedor recusava o lote.
import { createHash } from 'node:crypto'

export type ChunkOptions = {
  /** Caracteres por trecho antes de subdividir. Padrão 1500. */
  maxChars?: number
  /** Caracteres do fim do trecho anterior copiados para o começo do seguinte. Padrão 200. */
  overlapChars?: number
}

export function chunkText(text: string, options: ChunkOptions = {}): string[] {
  const maxChars = options.maxChars ?? 1500
  const overlapChars = options.overlapChars ?? 200

  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)

  const sentenceSegments: string[] = []
  for (const paragraph of paragraphs) {
    if (paragraph.length <= maxChars) {
      sentenceSegments.push(paragraph)
      continue
    }
    const sentences = paragraph.split(/\.(?:\s|\n)/).filter((s) => s.trim().length > 0)
    let current = ''
    for (const sentence of sentences) {
      const candidate = current ? `${current}. ${sentence.trim()}` : sentence.trim()
      if (candidate.length > maxChars && current.length > 0) {
        sentenceSegments.push(current.trim())
        current = sentence.trim()
      } else current = candidate
    }
    if (current.trim().length > 0) sentenceSegments.push(current.trim())
  }
  const segments = sentenceSegments.flatMap((s) => cutAtLimit(s, maxChars))

  const chunks: string[] = []
  segments.forEach((segment, i) => {
    if (i === 0) return void chunks.push(segment)
    const previous = chunks[chunks.length - 1] ?? ''
    const tail = previous.length > overlapChars ? tailOf(previous, overlapChars) : previous
    chunks.push(`${tail}\n${segment}`.trim())
  })
  return chunks.filter((c) => c.length > 0)
}

/**
 * Último recurso: corta nos espaços, mantendo as quebras de linha de dentro de cada pedaço. Uma
 * palavra maior que o limite é cortada no meio: melhor um trecho partido que um lote recusado.
 */
function cutAtLimit(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text]
  const pieces: string[] = []
  let current = ''
  const close = () => {
    const piece = current.trim()
    if (piece) pieces.push(piece)
    current = ''
  }
  // Cada token leva o espaço (ou a quebra de linha) que vem antes da palavra.
  for (const token of text.match(/\s*\S+/g) ?? []) {
    const word = token.trim()
    if (word.length > maxChars) {
      close()
      for (let i = 0; i < word.length;) {
        const end = endWithoutSplitting(word, i, i + maxChars)
        pieces.push(word.slice(i, end))
        i = end
      }
    } else if ((current + token).trim().length > maxChars) {
      close()
      current = word
    } else current += token
  }
  close()
  return pieces
}

// Cortar no meio de um par substituto (emoji) deixa meia letra, que o banco recusa.
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff

function endWithoutSplitting(text: string, start: number, end: number): number {
  if (end >= text.length) return text.length
  return isHigh(text.charCodeAt(end - 1)) && end - 1 > start ? end - 1 : end
}

function tailOf(text: string, length: number): string {
  const start = text.length - length
  return text.slice(isLow(text.charCodeAt(start)) ? start + 1 : start)
}

/** SHA-256 em hexadecimal, para saber se o conteúdo mudou. */
export const contentHash = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex')

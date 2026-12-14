// Toda chamada de modelo passa por lib/ai (2.7): fora dali ninguém importa o AI SDK, senão a
// chamada escapa do medidor e da cota.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SDK =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](?:ai(?:\/[^'"]*)?|@ai-sdk\/[^'"]+)['"]/

const importers = ['app', 'lib', 'components', 'workers']
  .filter((dir) => existsSync(join(ROOT, dir)))
  .flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.[cm]?[jt]sx?$/.test(file))
      .map((file) => `${dir}/${file.replaceAll('\\', '/')}`),
  )
  .filter((path) => SDK.test(readFileSync(join(ROOT, path), 'utf8')))

describe('AI SDK só em lib/ai', () => {
  it('a busca enxerga as formas de importar', () => {
    for (const line of [
      "import { generateText } from 'ai'",
      "import type { X } from 'ai/test'",
      "await import('@ai-sdk/openai')",
      "require('ai')",
      "import '@ai-sdk/google'",
    ]) {
      expect(SDK.test(line), line).toBe(true)
    }
    expect(SDK.test("import { x } from '@/lib/ai/call'")).toBe(false)
  })

  it('lib/ai usa o SDK', () => {
    expect(importers.filter((path) => path.startsWith('lib/ai/'))).not.toEqual([])
  })

  it('nenhum arquivo fora de lib/ai importa ai nem @ai-sdk/*', () => {
    expect(importers.filter((path) => !path.startsWith('lib/ai/'))).toEqual([])
  })
})

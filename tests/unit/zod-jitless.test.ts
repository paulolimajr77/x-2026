// 1.32-B: o zod 4 testa `new Function` para acelerar a validação; com a CSP isso vira relatório
// em toda tela. No navegador ele roda sem eval (jitless), ligado no layout raiz.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

describe('zod sem eval no navegador', () => {
  it('o componente liga o jitless', async () => {
    await import('@/components/layout/ZodJitless')
    expect(z.config().jitless).toBe(true)
  })

  it('o layout raiz usa o componente', () => {
    const layout = readFileSync(join(process.cwd(), 'app/layout.tsx'), 'utf8')
    expect(layout).toMatch(/<ZodJitless\s*\/>/)
  })
})

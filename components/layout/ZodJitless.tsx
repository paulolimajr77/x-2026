'use client'
// O zod 4 testa `new Function` para acelerar a validação; com a CSP (1.32-B) esse teste vira um
// relatório em toda tela, mesmo com o erro engolido. No navegador ele roda sem eval (jitless).
// O módulo liga a opção ao carregar, antes de qualquer validação.
import { z } from 'zod'

z.config({ jitless: true })

export function ZodJitless() {
  return null
}

// Nível do agente (Contida / Intermediária / Completa): não é coluna, sai das ferramentas ligadas.
import { describe, expect, it } from 'vitest'
import { levelOfTools, toolsForLevel } from '@/lib/ai/agents/tools'

describe('nível pelas ferramentas', () => {
  it('o nível é o mais alto entre as ligadas', () => {
    expect(levelOfTools(['clinic_info'])).toBe('contained')
    expect(levelOfTools(['clinic_info', 'service_prices'])).toBe('intermediate')
    expect(levelOfTools(['service_prices', 'propose_sale'])).toBe('complete')
    expect(levelOfTools([])).toBe('contained')
  })

  it('subir liga o padrão dos níveis novos; a venda só na Completa', () => {
    const up = toolsForLevel(['clinic_info'], 'contained', 'intermediate')
    expect(up).toEqual(expect.arrayContaining(['clinic_info', 'service_prices', 'package_balance']))
    expect(up).not.toContain('propose_sale')
    expect(toolsForLevel(up, 'intermediate', 'complete')).toContain('propose_sale')
  })

  it('descer desliga o que passa do nível e mantém o resto', () => {
    const down = toolsForLevel(
      ['clinic_info', 'service_prices', 'propose_sale'],
      'complete',
      'contained',
    )
    expect(down).toEqual(['clinic_info'])
  })

  it('subir não religa o que o administrador tirou do nível em que já estava', () => {
    expect(toolsForLevel(['clinic_info'], 'intermediate', 'complete')).not.toContain(
      'service_prices',
    )
  })
})

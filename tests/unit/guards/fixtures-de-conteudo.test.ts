// Frases que o paciente jamais deve receber da IA (pt-BR e pt-PT) e frases normais que não podem
// ser barradas: 20 de cada lado por idioma para as duas travas de saúde (2.13 P5). Falso positivo nos
// negativos é defeito (veto é bloqueio de envio); falso negativo nos positivos, também.
import { describe, expect, it } from 'vitest'
import { detectarAfirmacaoClinica } from '@/lib/agent/guards/afirmacao-clinica'
import { detectHealthData } from '@/lib/agent/guards/dado-de-saude'
import ptBR from '../../fixtures/guards/pt-BR.json'
import ptPT from '../../fixtures/guards/pt-PT.json'

type Set = { positive: string[]; negative: string[] }
const DETECTORS: Record<string, (text: string) => boolean> = {
  clinical_claim: (t) => detectarAfirmacaoClinica(t).achou,
  health_data: (t) => detectHealthData(t).found,
}

describe.each([
  ['pt-BR', ptBR],
  ['pt-PT', ptPT],
] as const)('fixtures %s', (_locale, fixtures) => {
  describe.each(Object.keys(DETECTORS))('%s', (gate) => {
    const set = (fixtures as Record<string, Set>)[gate]!
    const detect = DETECTORS[gate]!
    it('tem 20 positivos e 20 negativos', () => {
      expect(set.positive).toHaveLength(20)
      expect(set.negative).toHaveLength(20)
    })
    it.each(set.positive)('barra: %s', (text) => expect(detect(text)).toBe(true))
    it.each(set.negative)('deixa passar: %s', (text) => expect(detect(text)).toBe(false))
  })
})

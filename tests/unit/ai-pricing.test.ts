// Custo da IA em micros de US$ (2.7). Preços: micros por 1 milhão de tokens.
import { describe, expect, it } from 'vitest'
import { costMicros, estimateMicros, type ModelPrice } from '@/lib/ai/pricing'

const FLAT: ModelPrice = {
  input: 2_500_000,
  output: 5_000_000,
  cached: null,
  longThreshold: null,
  longInput: null,
  longOutput: null,
  longCached: null,
}
const LONG: ModelPrice = {
  ...FLAT,
  cached: 250_000,
  longThreshold: 200_000,
  longInput: 5_000_000,
  longOutput: 10_000_000,
  longCached: 500_000,
}
const step = (inputTokens: number, outputTokens = 0, cachedTokens = 0) => ({
  inputTokens,
  outputTokens,
  cachedTokens,
})

describe('costMicros', () => {
  it('cobra entrada e saída pelo preço por milhão', () => {
    expect(costMicros(FLAT, [step(1000)])).toBe(2500)
    expect(costMicros(FLAT, [step(1000, 500)])).toBe(5000)
    expect(costMicros(FLAT, [])).toBe(0)
  })

  it('tokens em cache já estão na entrada e usam o preço de cache', () => {
    expect(costMicros({ ...FLAT, cached: 250_000 }, [step(1000, 0, 400)])).toBe(1600)
  })

  it('sem preço de cache, o cache custa o mesmo que a entrada', () => {
    expect(costMicros(FLAT, [step(1000, 0, 400)])).toBe(2500)
  })

  it('arredonda para cima uma vez por chamada, não a cada passo', () => {
    const price = { ...FLAT, input: 1_500_000 }
    expect(costMicros(price, [step(1), step(1), step(1)])).toBe(5) // 4,5; por passo daria 6
  })

  it('ER-92: num turno de 3 passos só o 3º passa da faixa e só ele paga o preço longo', () => {
    const steps = [step(100_000, 1000), step(150_000, 1000), step(250_000, 1000)]
    expect(costMicros(LONG, steps)).toBe(255_000 + 380_000 + 1_260_000)
  })

  it('no limite exato ainda é a faixa curta', () => {
    expect(costMicros(LONG, [step(200_000)])).toBe(500_000)
    expect(costMicros(LONG, [step(200_001)])).toBe(1_000_005)
  })

  it('cache na faixa longa usa o preço de cache longo', () => {
    expect(costMicros(LONG, [step(300_000, 0, 100_000)])).toBe(1_000_000 + 50_000)
  })
})

describe('estimateMicros', () => {
  it('3,5 caracteres por token mais a saída máxima', () => {
    expect(estimateMicros(FLAT, 3500, 500)).toBe(2500 + 2500)
  })

  it('arredonda os tokens e o valor para cima', () => {
    expect(estimateMicros(FLAT, 10, 0)).toBe(8) // 3 tokens a 2,5
  })

  it('passou da faixa: entrada e saída pelo preço longo', () => {
    const price = { ...LONG, longThreshold: 1000 }
    expect(estimateMicros(price, 3501, 100)).toBe(1001 * 5 + 100 * 10)
    expect(estimateMicros(price, 3500, 100)).toBe(2500 + 500)
  })
})

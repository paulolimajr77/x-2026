// Leitura do veredito do juiz de promessa (2.13 P9): o que vale quando ele não responde direito.
import { describe, expect, it } from 'vitest'
import { classifyPromise, parsePromiseClassification } from '@/lib/agent/guards/promise/semantic'

const OFERTA = 'Se precisar, chamo uma pessoa da equipe.'
const PASSAGEM = 'Vou passar para a equipe.'

describe('veredito do juiz', () => {
  it('lê o JSON mesmo com texto em volta', () => {
    const v = parsePromiseClassification(
      'Claro: {"isPromise":true,"suspectPhrase":"grátis","prometeuRetornoHumano":false}',
      'É grátis.',
    )
    expect(v).toMatchObject({ isPromise: true, suspectPhrase: 'grátis' })
  })

  it('resposta ilegível ou juiz fora do ar: o léxico decide o retorno humano', async () => {
    expect(parsePromiseClassification('não sei', PASSAGEM)).toMatchObject({
      isPromise: false,
      prometeuRetornoHumano: true,
    })
    const down = await classifyPromise(() => Promise.reject(new Error('timeout')), {
      candidate: PASSAGEM,
    })
    expect(down).toMatchObject({ prometeuRetornoHumano: true, falhou: true })
  })

  it('juiz fora do ar: a oferta condicional não passa a conversa a ninguém', () => {
    expect(parsePromiseClassification('', OFERTA).prometeuRetornoHumano).toBe(false)
  })
})

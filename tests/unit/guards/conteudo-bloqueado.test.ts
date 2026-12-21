import { describe, expect, it } from 'vitest'
import {
  identificarConteudoBloqueado,
  LlmConteudoBloqueadoError,
} from '@/lib/ai/conteudo-bloqueado'
describe('bloqueio do provedor não é erro de JSON, promessa ou saldo', () => {
  it('reconhece a falha de validação com feedback recebido em HTTP 200', () => {
    const error = Object.assign(new Error('validation; dado que não deve aparecer'), {
      statusCode: 200,
      cause: {
        value: {
          promptFeedback: { blockReason: 'PROHIBITED_CONTENT' },
          usageMetadata: { promptTokenCount: 12 },
          secret: 'DADO-PRIVADO',
        },
      },
    })
    const result = identificarConteudoBloqueado(error)
    expect(result).toBeInstanceOf(LlmConteudoBloqueadoError)
    expect(result?.motivo).toBe('PROHIBITED_CONTENT')
    expect(result?.statusCode).toBe(200)
    expect(result?.message).not.toContain('DADO-PRIVADO')
    expect(result?.message).not.toContain('validation')
  })
  it('reconhece corpo JSON do erro SDK sem transferi-lo à mensagem', () => {
    expect(
      identificarConteudoBloqueado({
        responseBody: JSON.stringify({
          promptFeedback: { blockReason: 'SAFETY' },
          content: 'DADO-PRIVADO',
        }),
      })?.motivo,
    ).toBe('SAFETY')
  })
  it('não troca autorização, saldo, JSON comum ou código arbitrário por bloqueio', () => {
    expect(
      identificarConteudoBloqueado({
        statusCode: 403,
        value: { promptFeedback: { blockReason: 'SAFETY' } },
      }),
    ).toBeNull()
    expect(identificarConteudoBloqueado(new Error('sem saldo'))).toBeNull()
    expect(identificarConteudoBloqueado({ value: { invalid: true } })).toBeNull()
    expect(
      identificarConteudoBloqueado({ value: { promptFeedback: { blockReason: 'DADO-PRIVADO' } } }),
    ).toBeNull()
  })
  it('termina em erro cíclico sem interpretar a mensagem como dado', () => {
    const cyclic: Record<string, unknown> = { message: 'PROHIBITED_CONTENT' }
    cyclic.cause = cyclic
    expect(identificarConteudoBloqueado(cyclic)).toBeNull()
  })
})

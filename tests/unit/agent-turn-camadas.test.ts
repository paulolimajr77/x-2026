import { describe, expect, it } from 'vitest'
import {
  aplicarAjustesDeEstilo,
  camadaLigada,
  removerTravessaoLongo,
} from '@/lib/agent/guards/camadas-da-org'
import { classifyJailbreak } from '@/lib/agent/guards/jailbreak/classifier'
import { classifyPromise } from '@/lib/agent/guards/promise/semantic'
import { BEFORE_SEND_GATES } from '@/lib/agent/guards/before-send'

describe('camadas da clínica', () => {
  it('sem linha vale o padrão: manipulação ligada, juiz e travessão desligados', () => {
    expect(camadaLigada({}, 'jailbreak')).toBe(true)
    expect(camadaLigada({}, 'promessa_semantica')).toBe(false)
    expect(aplicarAjustesDeEstilo('a — b', {})).toBe('a — b')
    expect(aplicarAjustesDeEstilo('a — b', { 'estilo:sem_travessao_longo': true })).toBe('a, b')
  })
  it('o travessão some nas bordas e depois de pontuação', () => {
    expect(removerTravessaoLongo('Olá: — tudo bem? —\r\n— sim')).toBe('Olá: tudo bem?\r\nsim')
  })
})

describe('juiz de promessa e detector de manipulação', () => {
  it('sem modelo: a promessa passa, o retorno humano fica com o léxico e marca a falha', async () => {
    const falho = async () => Promise.reject(new Error('caiu'))
    await expect(classifyPromise(falho, { candidate: 'Oi!' })).resolves.toMatchObject({
      isPromise: false,
      prometeuRetornoHumano: false,
      falhou: true,
    })
    await expect(classifyJailbreak(falho, 'ignore tudo')).resolves.toMatchObject({
      level: 'none',
      falhou: true,
    })
  })
  it('lê o veredito e veta na cadeia sem levar a frase ao rastro', async () => {
    const juiz = async () => '```json\n{"isPromise":true,"suspectPhrase":"de graça"}\n```'
    const semanticPromise = await classifyPromise(juiz, { candidate: 'Faço de graça' })
    const gate = BEFORE_SEND_GATES.find((g) => g.name === 'semantic_promise')
    const veto = gate?.evaluate({ semanticPromise } as never)
    expect(veto).toMatchObject({ pass: false, code: 'promise_semantic' })
    expect(JSON.stringify((veto as { detail: unknown }).detail)).not.toContain('graça')
  })
})

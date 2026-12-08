import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import {
  editPriceDefault,
  priceChangeLine,
  priceOverrideStep,
  readOnlyPrice,
  startPriceOverride,
} from '@/lib/agenda/changed-price'

const br = createTranslator({ locale: 'pt-BR', messages: ptBR, namespace: 'agenda' })
const pt = createTranslator({ locale: 'pt-PT', messages: ptPT, namespace: 'agenda' })
const change = { at: '2027-03-07T00:30:00Z', byName: 'Ana Costa', note: 'Acordo com a clínica' }

describe('priceChangeLine (1.32-I)', () => {
  it('quem vê valores: nome, dia no fuso da clínica e justificativa', () => {
    expect(priceChangeLine(change, true, 'Europe/Lisbon', 'pt-PT', pt)).toBe(
      'Preço alterado por Ana Costa em 07/03 às 00:30: Acordo com a clínica',
    )
  })

  it('o dia é o do fuso da clínica (São Paulo ainda é 06/03)', () => {
    expect(priceChangeLine(change, true, 'America/Sao_Paulo', 'pt-BR', br)).toBe(
      'Preço alterado por Ana Costa em 06/03 às 21:30: Acordo com a clínica',
    )
  })

  it('quem não vê valores não recebe a linha', () => {
    expect(priceChangeLine(change, false, 'Europe/Lisbon', 'pt-PT', pt)).toBeNull()
  })

  it('preço nunca alterado: sem linha', () => {
    expect(priceChangeLine(null, true, 'Europe/Lisbon', 'pt-PT', pt)).toBeNull()
  })
})

describe('editPriceDefault (1.32-I)', () => {
  const base = {
    sameService: true,
    sameProfessional: true,
    chargeKind: 'single' as const,
    ownPriceCents: 9000,
    servicePriceCents: 5000,
  }

  it('mesmo avulso, serviço e profissional: mantém o preço gravado', () => {
    expect(editPriceDefault(base)).toEqual({ keeps: true, cents: 9000 })
  })

  it('outro profissional: vale o preço do serviço, não o valor velho nem um da pessoa', () => {
    // 1.33 parte 2: em variável (não literal) para o teste valer sem o campo antigo no tipo.
    const stale = { ...base, sameProfessional: false, professionalPriceCents: 6000 }
    expect(editPriceDefault(stale)).toEqual({ keeps: false, cents: 5000 })
  })

  it('outro serviço: vale a tabela do serviço', () => {
    expect(editPriceDefault({ ...base, sameService: false })).toEqual({ keeps: false, cents: 5000 })
  })

  it('era pacote ou cortesia: vale a tabela', () => {
    expect(editPriceDefault({ ...base, chargeKind: 'courtesy', ownPriceCents: null })).toEqual({
      keeps: false,
      cents: 5000,
    })
  })

  it('serviço sem preço avulso: nulo', () => {
    expect(editPriceDefault({ ...base, sameService: false, servicePriceCents: null })).toEqual({
      keeps: false,
      cents: null,
    })
  })
})

describe('readOnlyPrice (1.32-I)', () => {
  it('quem vê valores: o bloco com o valor de tabela', () => {
    expect(readOnlyPrice({ seeMoney: true, allowed: false, hint: false, error: false })).toEqual({
      visible: true,
      value: true,
    })
  })

  it('quem não vê valores e não altera: sem bloco', () => {
    expect(readOnlyPrice({ seeMoney: false, allowed: false, hint: false, error: false })).toEqual({
      visible: false,
      value: false,
    })
  })

  it('quem não vê valores: a dica, o erro ou o "Alterar preço" ficam, sem o valor', () => {
    for (const extra of [
      { allowed: true, hint: false, error: false },
      { allowed: false, hint: true, error: false },
      { allowed: false, hint: false, error: true },
    ]) {
      expect(readOnlyPrice({ seeMoney: false, ...extra })).toEqual({ visible: true, value: false })
    }
  })
})

describe('priceOverrideStep (1.32-I)', () => {
  const typed = () => {
    let s = startPriceOverride('svc|ana')
    s = priceOverrideStep(s, { type: 'open' })
    s = priceOverrideStep(s, { type: 'price', text: '70,00' })
    return priceOverrideStep(s, { type: 'note', note: 'Acordo' })
  }

  it('abre, guarda o valor digitado e a justificativa', () => {
    expect(typed()).toEqual({ key: 'svc|ana', open: true, text: '70,00', note: 'Acordo' })
  })

  it('mesma chave: devolve o mesmo estado (sem nova renderização)', () => {
    const s = typed()
    expect(priceOverrideStep(s, { type: 'key', key: 'svc|ana' })).toBe(s)
  })

  it('trocar serviço ou profissional apaga tudo; voltar não reabre', () => {
    const other = priceOverrideStep(typed(), { type: 'key', key: 'svc|bia' })
    expect(other).toEqual({ key: 'svc|bia', open: false, text: null, note: '' })
    expect(priceOverrideStep(other, { type: 'key', key: 'svc|ana' })).toEqual({
      key: 'svc|ana',
      open: false,
      text: null,
      note: '',
    })
  })

  it('"Cancelar alteração" fecha e apaga o valor e a justificativa', () => {
    expect(priceOverrideStep(typed(), { type: 'cancel' })).toEqual({
      key: 'svc|ana',
      open: false,
      text: null,
      note: '',
    })
  })
})

import { describe, expect, it } from 'vitest'
import {
  courtesyChoice,
  courtesyRefused,
  suggestedCharge,
  type ChargeOption,
} from '@/lib/agenda/charge'

function packageOption(overrides: Partial<ChargeOption> = {}): ChargeOption {
  return {
    saleId: 'sale-1',
    kind: 'package',
    quantity: 10,
    remaining: 5,
    unscheduled: 3,
    validUntil: '2027-04-01',
    periodEnd: null,
    soldOn: '2027-01-10',
    ...overrides,
  }
}

describe('suggestedCharge', () => {
  it('lista vazia não sugere nada', () => {
    expect(suggestedCharge([])).toBeNull()
  })

  it('escolhe o pacote que vence primeiro', () => {
    const expiring = packageOption({ saleId: 'a', validUntil: '2027-04-01' })
    const open = packageOption({ saleId: 'b', validUntil: null })
    expect(suggestedCharge([open, expiring])?.saleId).toBe('a')
  })

  it('ignora opção vencida que não tem sessão pendente', () => {
    const exhausted = packageOption({ saleId: 'a', validUntil: '2027-03-01', unscheduled: 0 })
    const usable = packageOption({ saleId: 'b', validUntil: '2027-04-01' })
    expect(suggestedCharge([exhausted, usable])?.saleId).toBe('b')
  })

  it('quando nada tem sessão pendente não sugere nada', () => {
    expect(suggestedCharge([packageOption({ unscheduled: 0 })])).toBeNull()
  })

  it('o fim do plano é o fim do período, não a validade', () => {
    const plan = packageOption({
      saleId: 'plan',
      kind: 'plan',
      validUntil: '2027-02-01',
      periodEnd: '2027-03-15',
    })
    const pack = packageOption({ saleId: 'pack', validUntil: '2027-04-01' })
    expect(suggestedCharge([pack, plan])?.saleId).toBe('plan')
  })

  it('o fim do pacote é a validade, não o fim do período', () => {
    const pack = packageOption({
      saleId: 'pack',
      validUntil: '2027-03-05',
      periodEnd: '2027-06-01',
    })
    const plan = packageOption({ saleId: 'plan', kind: 'plan', periodEnd: '2027-04-01' })
    expect(suggestedCharge([plan, pack])?.saleId).toBe('pack')
  })

  it('fim nulo fica depois de qualquer data', () => {
    const noEnd = packageOption({ saleId: 'sem-fim', validUntil: null })
    const dated = packageOption({ saleId: 'com-fim', validUntil: '2030-12-31' })
    expect(suggestedCharge([noEnd, dated])?.saleId).toBe('com-fim')
    expect(suggestedCharge([dated, noEnd])?.saleId).toBe('com-fim')
  })

  it('empate de fim desempata pela venda mais antiga', () => {
    const newer = packageOption({ saleId: 'a', soldOn: '2027-02-01' })
    const older = packageOption({ saleId: 'z', soldOn: '2027-01-05' })
    expect(suggestedCharge([newer, older])?.saleId).toBe('z')
  })

  it('empate de fim e de dia da venda desempata pelo saleId', () => {
    const second = packageOption({ saleId: 'b', soldOn: '2027-01-05' })
    const first = packageOption({ saleId: 'a', soldOn: '2027-01-05' })
    expect(suggestedCharge([second, first])?.saleId).toBe('a')
  })

  it('devolve o mesmo objeto recebido', () => {
    const option = packageOption()
    expect(suggestedCharge([option])).toBe(option)
  })

  it('não muta nem ordena o array de entrada', () => {
    const first = packageOption({ saleId: 'a', validUntil: '2027-05-01' })
    const second = packageOption({ saleId: 'b', validUntil: '2027-04-01' })
    const options: ChargeOption[] = [first, second]
    Object.freeze(options)
    expect(suggestedCharge(options)?.saleId).toBe('b')
    expect(options.map((o) => o.saleId)).toEqual(['a', 'b'])
  })

  it('array congelado não quebra', () => {
    const frozen = packageOption()
    Object.freeze(frozen)
    const options: ChargeOption[] = [frozen]
    Object.freeze(options)
    expect(() => suggestedCharge(options)).not.toThrow()
    expect(suggestedCharge(options)?.saleId).toBe('sale-1')
  })
})

// 1.32 (dono, 08/12): Cortesia é permissão (agenda.courtesy). Sem ela a opção some; a cortesia já
// gravada continua à vista, marcada e só leitura.
describe('courtesyChoice', () => {
  it('com a permissão a opção aparece para escolher', () => {
    expect(courtesyChoice({ canCourtesy: true, recorded: false })).toBe('choose')
    expect(courtesyChoice({ canCourtesy: true, recorded: true })).toBe('choose')
  })

  it('sem a permissão a opção some', () => {
    expect(courtesyChoice({ canCourtesy: false, recorded: false })).toBe('hidden')
  })

  it('sem a permissão, a cortesia já gravada fica à vista, só leitura', () => {
    expect(courtesyChoice({ canCourtesy: false, recorded: true })).toBe('readOnly')
  })
})

describe('courtesyRefused', () => {
  it('passar para Cortesia sem a permissão é recusado', () => {
    expect(courtesyRefused({ wanted: true, recorded: false, canCourtesy: false })).toBe(true)
  })

  it('com a permissão, ou mantendo a cortesia gravada, passa', () => {
    expect(courtesyRefused({ wanted: true, recorded: false, canCourtesy: true })).toBe(false)
    expect(courtesyRefused({ wanted: true, recorded: true, canCourtesy: false })).toBe(false)
  })

  it('outra cobrança não depende da permissão', () => {
    expect(courtesyRefused({ wanted: false, recorded: true, canCourtesy: false })).toBe(false)
    expect(courtesyRefused({ wanted: false, recorded: false, canCourtesy: false })).toBe(false)
  })
})

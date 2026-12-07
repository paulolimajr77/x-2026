import { describe, expect, it } from 'vitest'
import { isEnding } from '@/lib/sales/ending'
import type { EndingInput } from '@/lib/sales/ending'

const TODAY = '2027-03-15'

const plan = (over: Partial<EndingInput> = {}): EndingInput => ({
  kind: 'plan',
  cancelled: false,
  periodEnd: null,
  validUntil: null,
  remaining: 0,
  lastUsedOn: null,
  ...over,
})

const pkg = (over: Partial<EndingInput> = {}): EndingInput => ({
  kind: 'package',
  cancelled: false,
  periodEnd: null,
  validUntil: null,
  remaining: 3,
  lastUsedOn: null,
  ...over,
})

describe('isEnding — plano', () => {
  it('periodEnd dentro da janela de 14 dias entra', () => {
    expect(isEnding(plan({ periodEnd: '2027-03-25' }), TODAY, false)).toBe(true)
    expect(isEnding(plan({ periodEnd: '2027-03-05' }), TODAY, false)).toBe(true)
    expect(isEnding(plan({ periodEnd: '2027-03-29' }), TODAY, false)).toBe(true)
    expect(isEnding(plan({ periodEnd: '2027-03-01' }), TODAY, false)).toBe(true)
    expect(isEnding(plan({ periodEnd: TODAY }), TODAY, false)).toBe(true)
  })

  it('periodEnd fora da janela não entra', () => {
    expect(isEnding(plan({ periodEnd: '2027-04-04' }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: '2027-03-30' }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: '2027-02-28' }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: null }), TODAY, false)).toBe(false)
  })

  it('data malformada ou inexistente conta como fora da janela', () => {
    expect(isEnding(plan({ periodEnd: '2027-3-20' }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: '20/03/2027' }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: '2027-02-30' }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: '' }), TODAY, false)).toBe(false)
  })

  it('ignora remaining e validUntil', () => {
    expect(isEnding(plan({ periodEnd: '2027-04-04', remaining: 0 }), TODAY, false)).toBe(false)
    expect(isEnding(plan({ periodEnd: '2027-03-20', remaining: 0 }), TODAY, false)).toBe(true)
    expect(
      isEnding(plan({ periodEnd: '2027-04-04', validUntil: '2027-03-20' }), TODAY, false),
    ).toBe(false)
  })
})

describe('isEnding — pacote', () => {
  it('remaining 0 ou 1 sem validade entra', () => {
    expect(isEnding(pkg({ remaining: 1 }), TODAY, false)).toBe(true)
    expect(isEnding(pkg({ remaining: 0 }), TODAY, false)).toBe(true)
  })

  it('remaining maior que 1 sem validade não entra', () => {
    expect(isEnding(pkg({ remaining: 3 }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: 2 }), TODAY, false)).toBe(false)
  })

  it('remaining inválido não conta como acabando', () => {
    expect(isEnding(pkg({ remaining: -1 }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: 0.5 }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: NaN }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: Infinity }), TODAY, false)).toBe(false)
  })

  it('validade dentro da janela entra mesmo com sessões sobrando', () => {
    expect(isEnding(pkg({ remaining: 3, validUntil: '2027-03-20' }), TODAY, false)).toBe(true)
    expect(isEnding(pkg({ remaining: 3, validUntil: '2027-03-01' }), TODAY, false)).toBe(true)
    expect(isEnding(pkg({ remaining: 3, validUntil: '2027-03-29' }), TODAY, false)).toBe(true)
  })

  it('validade fora da janela não entra', () => {
    expect(isEnding(pkg({ remaining: 3, validUntil: '2027-03-30' }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: 3, validUntil: '2027-02-28' }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: 3, validUntil: '2027-02-30' }), TODAY, false)).toBe(false)
  })

  it('validade inválida não impede o aviso por sessões restantes', () => {
    expect(isEnding(pkg({ remaining: 1, validUntil: 'lixo' }), TODAY, false)).toBe(true)
  })

  it('ignora periodEnd', () => {
    expect(isEnding(pkg({ remaining: 3, periodEnd: '2027-03-20' }), TODAY, false)).toBe(false)
  })
})

describe('isEnding — desqualificadores', () => {
  it('cancelada nunca entra', () => {
    expect(isEnding(plan({ periodEnd: '2027-03-20', cancelled: true }), TODAY, false)).toBe(false)
    expect(isEnding(pkg({ remaining: 1, cancelled: true }), TODAY, false)).toBe(false)
  })

  it('venda mais nova nunca entra', () => {
    expect(isEnding(plan({ periodEnd: '2027-03-20' }), TODAY, true)).toBe(false)
    expect(isEnding(pkg({ remaining: 0 }), TODAY, true)).toBe(false)
  })
})

describe('isEnding — pacote todo usado depois de 60 dias', () => {
  it('última sessão há 59 dias ainda entra', () => {
    expect(isEnding(pkg({ remaining: 0, lastUsedOn: '2027-01-15' }), TODAY, false)).toBe(true)
  })

  it('última sessão há 60 dias sai', () => {
    expect(isEnding(pkg({ remaining: 0, lastUsedOn: '2027-01-14' }), TODAY, false)).toBe(false)
  })

  it('última sessão há mais de 60 dias sai', () => {
    expect(isEnding(pkg({ remaining: 0, lastUsedOn: '2026-12-01' }), TODAY, false)).toBe(false)
  })

  it('sessão usada hoje ainda entra', () => {
    expect(isEnding(pkg({ remaining: 0, lastUsedOn: TODAY }), TODAY, false)).toBe(true)
  })

  it('a data de validade não segura um pacote todo usado há 60 dias', () => {
    expect(
      isEnding(
        pkg({ remaining: 0, lastUsedOn: '2027-01-14', validUntil: '2027-03-20' }),
        TODAY,
        false,
      ),
    ).toBe(false)
  })

  it('pacote com sessões sobrando não usa a regra', () => {
    expect(isEnding(pkg({ remaining: 2, lastUsedOn: '2026-12-01' }), TODAY, false)).toBe(false)
  })

  it('pacote todo usado sem data de sessão continua na janela', () => {
    expect(isEnding(pkg({ remaining: 0, lastUsedOn: null }), TODAY, false)).toBe(true)
  })

  it('data de última sessão malformada não tira o pacote', () => {
    expect(isEnding(pkg({ remaining: 0, lastUsedOn: '2026-02-30' }), TODAY, false)).toBe(true)
  })

  it('a regra não vale para plano', () => {
    expect(
      isEnding(
        plan({ periodEnd: '2027-03-20', remaining: 0, lastUsedOn: '2026-12-01' }),
        TODAY,
        false,
      ),
    ).toBe(true)
  })
})

describe('isEnding — hoje', () => {
  it('recusa hoje malformado ou inexistente antes de qualquer retorno', () => {
    expect(() => isEnding(plan({ periodEnd: '2027-03-20' }), '2027-02-29', false)).toThrow(
      RangeError,
    )
    expect(() => isEnding(plan({ periodEnd: '2027-03-20' }), '15/03/2027', false)).toThrow(
      RangeError,
    )
    expect(() => isEnding(plan({ periodEnd: '2027-03-20' }), '2027-02-29', false)).toThrow(
      'invalid_day',
    )
    expect(() => isEnding(pkg({ remaining: 0, cancelled: true }), '2027-13-01', true)).toThrow(
      RangeError,
    )
    expect(() => isEnding(plan({ periodEnd: '2027-03-20' }), '', false)).toThrow(RangeError)
  })
})

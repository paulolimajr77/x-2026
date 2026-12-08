import { describe, expect, it } from 'vitest'
import { centsToInput } from '@/lib/money'
import { packageListing } from '@/lib/services/pricing'
import { emptyDraft, parseServiceDraft, type ServiceDraft } from '@/lib/services/schema'

const base = (over: Partial<ServiceDraft> = {}): ServiceDraft => ({
  ...emptyDraft('PT'),
  name: 'Fisioterapia',
  durationMin: '60',
  sellsSingle: true,
  singlePrice: '150',
  vatMode: 'exempt',
  vatReason: 'Isento de IVA (saúde)',
  ...over,
})

const errorsOf = (draft: ServiceDraft, country: 'BR' | 'PT' = 'PT') => {
  const r = parseServiceDraft(draft, 'pt-PT', country)
  return r.ok ? {} : r.fieldErrors
}

describe('parseServiceDraft', () => {
  it('avulso + pacote (com pack) vira centavos inteiros; faixas não vão mais', () => {
    const r = parseServiceDraft(
      base({
        sellsPackage: true,
        packs: [{ sessions: '5', total: '650', active: true }],
      }),
      'pt-PT',
      'PT',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.service).toMatchObject({
      name: 'Fisioterapia',
      duration_min: 60,
      sells_single: true,
      sells_package: true,
      single_price_cents: 15000,
      package_discount_enabled: false,
      vat_mode: 'exempt',
      vat_exemption_reason: 'Isento de IVA (saúde)',
    })
    expect(r.value.tiers).toEqual([]) // 1.33: as faixas deixam de ser enviadas
    expect(r.value.terms).toEqual([])
  })

  it('plano: a mensalidade é a vigência de 1 mês e as outras vêm junto', () => {
    const r = parseServiceDraft(
      base({
        sellsSingle: false,
        sellsPlan: true,
        planSessionsPerWeek: 2,
        monthlyPrice: '480',
        terms: [{ months: 3, price: '456' }],
      }),
      'pt-PT',
      'PT',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.terms).toEqual([
      { months: 1, monthly_price_cents: 48000 },
      { months: 3, monthly_price_cents: 45600 },
    ])
    expect(r.value.service.plan_sessions_per_week).toBe(2)
  })

  it('exige nome, duração entre 5 e 600 e uma forma de venda', () => {
    expect(errorsOf(base({ name: '  ' }))).toHaveProperty('name')
    expect(errorsOf(base({ durationMin: '4' }))).toHaveProperty('durationMin')
    expect(errorsOf(base({ durationMin: '601' }))).toHaveProperty('durationMin')
    expect(errorsOf(base({ durationMin: '60,5' }))).toHaveProperty('durationMin')
    expect(errorsOf(base({ sellsSingle: false }))).toHaveProperty('sell')
  })

  it('valor zero, negativo ou ilegível é recusado', () => {
    expect(errorsOf(base({ singlePrice: '0' }))).toHaveProperty('singlePrice')
    expect(errorsOf(base({ singlePrice: '-5' }))).toHaveProperty('singlePrice')
    expect(errorsOf(base({ singlePrice: 'abc' }))).toHaveProperty('singlePrice')
    expect(errorsOf(base({ singlePrice: '' }))).toHaveProperty('singlePrice')
  })

  it('1.33: o schema ignora as faixas (não valida, não devolve erro de faixa nem as envia)', () => {
    const bad = [
      { minQty: '1', unitPrice: '100' }, // quantidade inválida
      { minQty: '5', unitPrice: '150' }, // não cai
      { minQty: '5', unitPrice: '0' }, // repetida e zerada
    ]
    const withPack = {
      sellsPackage: true,
      packageDiscountEnabled: true,
      packs: [{ sessions: '5', total: '650', active: true }],
      tiers: bad,
    }
    const r = parseServiceDraft(base(withPack), 'pt-PT', 'PT')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.tiers).toEqual([])
    expect(r.value.service.package_discount_enabled).toBe(false)
    expect(errorsOf(base(withPack))).not.toHaveProperty('tiers')
  })

  it('plano: frequência de 1 a 14 e mensalidade positiva', () => {
    const plan = { sellsSingle: false, sellsPlan: true, monthlyPrice: '480' }
    expect(errorsOf(base({ ...plan, planSessionsPerWeek: 0 }))).toHaveProperty('plan')
    expect(errorsOf(base({ ...plan, planSessionsPerWeek: 15 }))).toHaveProperty('plan')
    expect(errorsOf(base({ ...plan, monthlyPrice: '' }))).toHaveProperty('monthlyPrice')
    expect(errorsOf(base({ ...plan, terms: [{ months: 6, price: '0' }] }))).toHaveProperty('terms')
  })

  it('IVA em Portugal: obrigatório; isento pede motivo; taxa vira pontos-base', () => {
    expect(errorsOf(base({ vatMode: '' }))).toHaveProperty('vat')
    expect(errorsOf(base({ vatMode: 'exempt', vatReason: ' ' }))).toHaveProperty('vat')
    const r = parseServiceDraft(base({ vatMode: 'rate', vatRate: '23' }), 'pt-PT', 'PT')
    expect(r.ok && r.value.service.vat_rate_bp).toBe(2300)
    expect(errorsOf(base({ vatMode: 'rate', vatRate: '101' }))).toHaveProperty('vat')
    expect(errorsOf(base({ vatMode: 'rate', vatRate: '' }))).toHaveProperty('vat')
  })

  it('no Brasil o IVA não existe: os campos são descartados', () => {
    const r = parseServiceDraft(base({ vatMode: 'rate', vatRate: '23' }), 'pt-BR', 'BR')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.service).toMatchObject({
      vat_mode: null,
      vat_rate_bp: null,
      vat_exemption_reason: null,
    })
  })

  it('descrição acima de 500 caracteres é recusada', () => {
    expect(errorsOf(base({ description: 'x'.repeat(501) }))).toHaveProperty('description')
  })
})

describe('centsToInput', () => {
  it('centavos viram o texto do campo, com vírgula', () => {
    expect(centsToInput(15000)).toBe('150,00')
    expect(centsToInput(13050)).toBe('130,50')
    expect(centsToInput(5)).toBe('0,05')
    expect(centsToInput(0)).toBe('0,00')
  })
})

describe('packageListing (coluna Pacote da lista)', () => {
  const tiers = [
    { minQty: 10, unitCents: 11000 },
    { minQty: 5, unitCents: 13000 },
  ]
  it('com desconto: a primeira faixa e "a partir de N"', () => {
    expect(
      packageListing({ singlePriceCents: 15000, packageDiscountEnabled: true }, tiers),
    ).toEqual({ unitCents: 13000, fromQty: 5 })
  })
  it('sem desconto ou sem faixa: o valor avulso, sem "a partir"', () => {
    expect(
      packageListing({ singlePriceCents: 15000, packageDiscountEnabled: false }, tiers),
    ).toEqual({ unitCents: 15000, fromQty: null })
    expect(packageListing({ singlePriceCents: 15000, packageDiscountEnabled: true }, [])).toEqual({
      unitCents: 15000,
      fromQty: null,
    })
  })
})

describe('parseServiceDraft: packs prontos (1.10c)', () => {
  const pkg = (packs: ServiceDraft['packs']) =>
    base({ sellsSingle: false, sellsPackage: true, singlePrice: '70', packs })

  it('packs viram sessões e centavos, na ordem da lista', () => {
    const r = parseServiceDraft(
      pkg([
        { sessions: '5', total: '300', active: true },
        { sessions: '10', total: '550', active: true },
      ]),
      'pt-PT',
      'PT',
    )
    expect(r.ok && r.value.packs).toEqual([
      { sessions: 5, total_cents: 30000, active: true, sort: 0 },
      { sessions: 10, total_cents: 55000, active: true, sort: 1 },
    ])
  })

  it('1.33: pack acima de avulso x sessões é aceito (sem teto)', () => {
    expect(errorsOf(pkg([{ sessions: '5', total: '360', active: true }]))).toEqual({})
  })

  it('1.33: serviço só de pacote não exige valor avulso', () => {
    expect(
      errorsOf(
        base({
          sellsSingle: false,
          sellsPackage: true,
          singlePrice: '',
          packs: [{ sessions: '6', total: '500', active: true }],
        }),
      ),
    ).toEqual({})
  })

  it('1.33: serviço que vende pacote sem nenhum pack ativo é erro do campo packs', () => {
    expect(errorsOf(pkg([]))).toEqual({ packs: 'package_needs_pack' })
    expect(errorsOf(pkg([{ sessions: '5', total: '300', active: false }]))).toEqual({
      packs: 'package_needs_pack',
    })
  })

  it('pack com sessões inválidas ou valor vazio é erro', () => {
    expect(errorsOf(pkg([{ sessions: '1', total: '60', active: true }]))).toHaveProperty('packs')
    expect(errorsOf(pkg([{ sessions: '5', total: '', active: true }]))).toHaveProperty('packs')
  })

  it('sem pacote, os packs vão vazios (o banco desliga os que havia)', () => {
    const r = parseServiceDraft(
      base({ packs: [{ sessions: '5', total: '300', active: true }] }),
      'pt-PT',
      'PT',
    )
    expect(r.ok && r.value.packs).toEqual([])
  })

  it('serviço novo começa sem packs', () => {
    expect(emptyDraft('BR').packs).toEqual([])
  })
})

describe('parseServiceDraft: profissionais (1.10d)', () => {
  const fisio = (professionals: ServiceDraft['professionals']) =>
    base({
      sellsPackage: true,
      singlePrice: '60',
      packs: [{ sessions: '5', total: '300', active: true }],
      professionals,
    })

  it('serviço novo começa sem ninguém marcado (todos fazem)', () => {
    expect(emptyDraft('PT').professionals).toEqual([])
  })

  it('quem faz, com avulso próprio (vazio = o do serviço) e valor de pack', () => {
    const r = parseServiceDraft(
      fisio([
        { userId: 'ana', singlePrice: '', packs: { '5': '300' } },
        { userId: 'rui', singlePrice: '120', packs: { '5': '500' } },
      ]),
      'pt-PT',
      'PT',
    )
    expect(r.ok && r.value.professionals).toEqual([
      { user_id: 'ana', single_price_cents: null, packs: [{ sessions: 5, total_cents: 30000 }] },
      { user_id: 'rui', single_price_cents: 12000, packs: [{ sessions: 5, total_cents: 50000 }] },
    ])
  })

  it('valor de pack vazio fica fora (vale o do pack)', () => {
    const r = parseServiceDraft(
      fisio([{ userId: 'ana', singlePrice: '', packs: { '5': '' } }]),
      'pt-PT',
      'PT',
    )
    expect(r.ok && r.value.professionals).toEqual([
      { user_id: 'ana', single_price_cents: null, packs: [] },
    ])
  })

  it('1.33: pack do profissional acima de avulso dele x sessões é aceito (sem teto)', () => {
    expect(errorsOf(fisio([{ userId: 'ana', singlePrice: '', packs: { '5': '301' } }]))).toEqual({})
  })

  it('avulso próprio inválido é erro', () => {
    expect(errorsOf(fisio([{ userId: 'ana', singlePrice: '0', packs: {} }]))).toEqual({
      professionals: 'moneyPositive',
    })
  })

  it('sem pacote, os valores de pack não vão', () => {
    const r = parseServiceDraft(
      base({ professionals: [{ userId: 'ana', singlePrice: '', packs: { '5': '300' } }] }),
      'pt-PT',
      'PT',
    )
    expect(r.ok && r.value.professionals).toEqual([
      { user_id: 'ana', single_price_cents: null, packs: [] },
    ])
  })
})

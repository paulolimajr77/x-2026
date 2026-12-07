// Formulário de serviço (doc 12 §31, §53, §63): rascunho em texto (como se digita), validação
// e conversão para o que o banco recebe (public.save_service). Módulo puro: serve à tela
// (passo a passo), à Server Action e aos testes. Dinheiro sempre em centavos inteiros.
// As mensagens de erro são CHAVES de messages/*.json › services.errors.*.
import type { CountryCode } from '@/lib/country'
import { centsToInput, parseMoneyInput, type MoneyLocale } from '@/lib/money'
import { packIssues } from './packs'

export type VatMode = '' | 'rate' | 'exempt'

export type DraftTier = { minQty: string; unitPrice: string }
/** Pack pronto (1.10c): sessões e valor do pack, em texto como se digita. */
export type DraftPack = { sessions: string; total: string; active: boolean }
/**
 * Profissional que faz o serviço (1.10d): avulso próprio (vazio = o do serviço) e valor de cada
 * pack, pela quantidade de sessões (vazio = o do pack). Estar na lista = faz o serviço.
 */
export type DraftProfessional = {
  userId: string
  singlePrice: string
  packs: Record<string, string>
}
/** Vigência de 2 a 12 meses (a de 1 mês é a mensalidade, sempre incluída). */
export type DraftTerm = { months: number; price: string }

/** O que se digita. Tudo texto (valor e quantidade), para a tela editar sem perder o que digitou. */
export type ServiceDraft = {
  id?: string
  name: string
  durationMin: string
  description: string
  isGroupClass: boolean
  sellsSingle: boolean
  sellsPackage: boolean
  sellsPlan: boolean
  singlePrice: string
  packageDiscountEnabled: boolean
  tiers: DraftTier[]
  packs: DraftPack[]
  planSessionsPerWeek: number
  monthlyPrice: string
  terms: DraftTerm[]
  vatMode: VatMode
  vatRate: string
  vatReason: string
  /** Quem faz o serviço (1.10d); vazio = todos. */
  professionals: DraftProfessional[]
}

export function emptyDraft(country: CountryCode): ServiceDraft {
  void country
  return {
    name: '',
    durationMin: '60',
    description: '',
    isGroupClass: false,
    sellsSingle: true,
    sellsPackage: false,
    sellsPlan: false,
    singlePrice: '',
    packageDiscountEnabled: false,
    tiers: [],
    packs: [],
    planSessionsPerWeek: 2,
    monthlyPrice: '',
    terms: [],
    vatMode: '',
    vatRate: '',
    vatReason: '',
    professionals: [],
  }
}

/** Corpo de public.save_service (p_service, p_tiers, p_terms, p_packs). */
export type ServicePayload = {
  service: {
    id?: string
    name: string
    duration_min: number
    description: string | null
    is_group_class: boolean
    sells_single: boolean
    sells_package: boolean
    sells_plan: boolean
    single_price_cents: number | null
    package_discount_enabled: boolean
    plan_sessions_per_week: number | null
    vat_mode: 'rate' | 'exempt' | null
    vat_rate_bp: number | null
    vat_exemption_reason: string | null
  }
  tiers: { min_qty: number; unit_price_cents: number }[]
  terms: { months: number; monthly_price_cents: number }[]
  /** Os packs que valem; o que não vier é desligado pelo banco. */
  packs: { sessions: number; total_cents: number; active: boolean; sort: number }[]
  /** Quem faz o serviço e os preços (p_professionals); vazio = todos, sem preço próprio. */
  professionals: {
    user_id: string
    single_price_cents: number | null
    packs: { sessions: number; total_cents: number }[]
  }[]
}

export type ServiceParseResult =
  { ok: true; value: ServicePayload } | { ok: false; fieldErrors: Record<string, string> }

const INTEGER = /^\d{1,6}$/

/**
 * Valida o rascunho pelas regras do banco (e dá mensagem de tela). Campos de forma de venda
 * desligada são descartados (faixas sem pacote com desconto, vigências sem plano, IVA no Brasil).
 * Chaves de erro por campo: name, durationMin, description, sell, singlePrice, tiers, plan,
 * monthlyPrice, terms, vat.
 */
export function parseServiceDraft(
  d: ServiceDraft,
  locale: MoneyLocale,
  country: CountryCode,
): ServiceParseResult {
  const errors: Record<string, string> = {}
  const fail = (field: string, key: string) => {
    if (!(field in errors)) errors[field] = key
  }

  const name = d.name.trim()
  if (name === '') fail('name', 'nameRequired')
  else if (name.length > 80) fail('name', 'tooLong')

  const durationText = d.durationMin.trim()
  const duration = INTEGER.test(durationText) ? Number(durationText) : NaN
  if (!(duration >= 5 && duration <= 600)) fail('durationMin', 'invalidDuration')

  const description = d.description.trim()
  if (description.length > 500) fail('description', 'tooLong')

  if (!d.sellsSingle && !d.sellsPackage && !d.sellsPlan) fail('sell', 'sellRequired')

  // Valor avulso (também é o valor cheio do pacote).
  let singleCents: number | null = null
  if (d.sellsSingle || d.sellsPackage) {
    const cents = parseMoneyInput(d.singlePrice, locale)
    if (cents === null) fail('singlePrice', 'invalidMoney')
    else if (cents <= 0) fail('singlePrice', 'moneyPositive')
    else singleCents = cents
  }

  // Faixas do pacote.
  const tiers: ServicePayload['tiers'] = []
  if (d.sellsPackage && d.packageDiscountEnabled) {
    for (const t of d.tiers) {
      const qtyText = t.minQty.trim()
      const qty = INTEGER.test(qtyText) ? Number(qtyText) : NaN
      const cents = parseMoneyInput(t.unitPrice, locale)
      if (!(qty >= 2 && qty <= 999)) fail('tiers', 'invalidQty')
      else if (cents === null || cents <= 0) fail('tiers', 'invalidMoney')
      else tiers.push({ min_qty: qty, unit_price_cents: cents })
    }
    tiers.sort((a, b) => a.min_qty - b.min_qty)
    tiers.forEach((t, i) => {
      if (i > 0 && t.min_qty === tiers[i - 1].min_qty) fail('tiers', 'duplicateTier')
      const previous = i > 0 ? tiers[i - 1].unit_price_cents : singleCents
      if (previous !== null && t.unit_price_cents >= previous) fail('tiers', 'tierNotLower')
    })
  }

  // Packs prontos (1.10c): mesmas regras do banco; o erro é o primeiro problema da lista.
  const packs: ServicePayload['packs'] = []
  if (d.sellsPackage) {
    const parsedPacks = d.packs.map((p) => {
      const qtyText = p.sessions.trim()
      return {
        sessions: INTEGER.test(qtyText) ? Number(qtyText) : NaN,
        totalCents: parseMoneyInput(p.total, locale) ?? NaN,
        active: p.active,
      }
    })
    const issue = packIssues(singleCents ?? 0, parsedPacks)[0]
    if (issue) fail('packs', issue.code)
    else
      parsedPacks.forEach((p, sort) =>
        packs.push({ sessions: p.sessions, total_cents: p.totalCents, active: p.active, sort }),
      )
  }

  // Profissionais (1.10d): mesmas regras do banco (valor do pack até avulso dele x sessões).
  const professionals: ServicePayload['professionals'] = []
  for (const p of d.professionals) {
    let own: number | null = null
    if (p.singlePrice.trim() !== '') {
      const cents = parseMoneyInput(p.singlePrice, locale)
      if (cents === null) fail('professionals', 'invalidMoney')
      else if (cents <= 0) fail('professionals', 'moneyPositive')
      else own = cents
    }
    const ownPacks: { sessions: number; total_cents: number }[] = []
    if (d.sellsPackage) {
      for (const pack of packs.filter((x) => x.active)) {
        const text = (p.packs[String(pack.sessions)] ?? '').trim()
        if (text === '') continue
        const cents = parseMoneyInput(text, locale)
        if (cents === null) fail('professionals', 'invalidMoney')
        else if (cents <= 0) fail('professionals', 'moneyPositive')
        else if (cents > (own ?? singleCents ?? 0) * pack.sessions)
          fail('professionals', 'pack_above_full_price')
        else ownPacks.push({ sessions: pack.sessions, total_cents: cents })
      }
    }
    professionals.push({
      user_id: p.userId,
      single_price_cents: d.sellsSingle || d.sellsPackage ? own : null,
      packs: ownPacks,
    })
  }

  // Plano mensal: a mensalidade é a vigência de 1 mês (sempre incluída).
  const terms: ServicePayload['terms'] = []
  let sessionsPerWeek: number | null = null
  if (d.sellsPlan) {
    if (
      !Number.isInteger(d.planSessionsPerWeek) ||
      d.planSessionsPerWeek < 1 ||
      d.planSessionsPerWeek > 14
    ) {
      fail('plan', 'invalidFrequency')
    } else sessionsPerWeek = d.planSessionsPerWeek

    const monthly = parseMoneyInput(d.monthlyPrice, locale)
    if (monthly === null) fail('monthlyPrice', 'invalidMoney')
    else if (monthly <= 0) fail('monthlyPrice', 'moneyPositive')
    else terms.push({ months: 1, monthly_price_cents: monthly })

    for (const t of d.terms) {
      const cents = parseMoneyInput(t.price, locale)
      if (!Number.isInteger(t.months) || t.months < 2 || t.months > 12) fail('terms', 'invalidTerm')
      else if (cents === null || cents <= 0) fail('terms', 'invalidMoney')
      else if (terms.some((x) => x.months === t.months)) fail('terms', 'invalidTerm')
      else terms.push({ months: t.months, monthly_price_cents: cents })
    }
    terms.sort((a, b) => a.months - b.months)
  }

  // IVA: só Portugal (no Brasil o banco recusa, aqui o campo é descartado).
  let vatMode: 'rate' | 'exempt' | null = null
  let vatRateBp: number | null = null
  let vatReason: string | null = null
  if (country === 'PT') {
    if (d.vatMode === 'rate') {
      const bp = parseMoneyInput(d.vatRate, locale) // "23" -> 2300 = 23,00%
      if (bp === null || bp > 10000) fail('vat', 'invalidVatRate')
      else {
        vatMode = 'rate'
        vatRateBp = bp
      }
    } else if (d.vatMode === 'exempt') {
      const reason = d.vatReason.trim()
      if (reason === '') fail('vat', 'vatReasonRequired')
      else if (reason.length > 200) fail('vat', 'tooLong')
      else {
        vatMode = 'exempt'
        vatReason = reason
      }
    } else fail('vat', 'vatRequired')
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors }

  return {
    ok: true,
    value: {
      service: {
        ...(d.id ? { id: d.id } : {}),
        name,
        duration_min: duration,
        description: description === '' ? null : description,
        is_group_class: d.isGroupClass,
        sells_single: d.sellsSingle,
        sells_package: d.sellsPackage,
        sells_plan: d.sellsPlan,
        single_price_cents: singleCents,
        package_discount_enabled: d.sellsPackage && d.packageDiscountEnabled,
        plan_sessions_per_week: sessionsPerWeek,
        vat_mode: vatMode,
        vat_rate_bp: vatRateBp,
        vat_exemption_reason: vatReason,
      },
      tiers,
      terms,
      packs,
      professionals,
    },
  }
}

/**
 * Passo do assistente (1 O básico, 2 Como vender, 3 Valores, 4 Profissionais) em que cada campo de
 * erro mora.
 */
export const FIELD_STEP: Record<string, 1 | 2 | 3 | 4> = {
  name: 1,
  durationMin: 1,
  description: 1,
  sell: 2,
  singlePrice: 3,
  tiers: 3,
  packs: 3,
  plan: 3,
  monthlyPrice: 3,
  terms: 3,
  vat: 3,
  professionals: 4,
}

// ---------------------------------------------------------------------------
// Leitura: linhas do banco e rascunho de edição
// ---------------------------------------------------------------------------

/** Linha de public.services. */
export type ServiceRow = {
  id: string
  name: string
  duration_min: number
  description: string | null
  is_group_class: boolean
  sells_single: boolean
  sells_package: boolean
  sells_plan: boolean
  single_price_cents: number | null
  package_discount_enabled: boolean
  plan_sessions_per_week: number | null
  vat_mode: 'rate' | 'exempt' | null
  vat_rate_bp: number | null
  vat_exemption_reason: string | null
  status: 'active' | 'inactive'
}

export type ServiceWithPrices = ServiceRow & {
  tiers: { minQty: number; unitCents: number }[]
  terms: { months: number; monthlyCents: number }[]
  packs: { id: string; sessions: number; totalCents: number; active: boolean; sort: number }[]
  /** Quem faz o serviço (1.10d). */
  professionals: { userId: string; singlePriceCents: number | null }[]
  /** Valor de pack por profissional (1.10d). */
  packPrices: { packId: string; userId: string; totalCents: number }[]
}

/** Serviço gravado -> rascunho para o editor (valores em texto, com vírgula). */
export function draftFromService(s: ServiceWithPrices): ServiceDraft {
  const money = (cents: number | null) => (cents === null ? '' : centsToInput(cents))
  return {
    id: s.id,
    name: s.name,
    durationMin: String(s.duration_min),
    description: s.description ?? '',
    isGroupClass: s.is_group_class,
    sellsSingle: s.sells_single,
    sellsPackage: s.sells_package,
    sellsPlan: s.sells_plan,
    singlePrice: money(s.single_price_cents),
    packageDiscountEnabled: s.package_discount_enabled,
    tiers: [...s.tiers]
      .sort((a, b) => a.minQty - b.minQty)
      .map((t) => ({ minQty: String(t.minQty), unitPrice: centsToInput(t.unitCents) })),
    packs: [...s.packs]
      .filter((p) => p.active)
      .sort((a, b) => a.sort - b.sort || a.sessions - b.sessions)
      .map((p) => ({
        sessions: String(p.sessions),
        total: centsToInput(p.totalCents),
        active: true,
      })),
    planSessionsPerWeek: s.plan_sessions_per_week ?? 2,
    monthlyPrice: money(s.terms.find((t) => t.months === 1)?.monthlyCents ?? null),
    terms: s.terms
      .filter((t) => t.months > 1)
      .sort((a, b) => a.months - b.months)
      .map((t) => ({ months: t.months, price: centsToInput(t.monthlyCents) })),
    vatMode: s.vat_mode ?? '',
    vatRate: s.vat_rate_bp === null ? '' : centsToInput(s.vat_rate_bp).replace(/,00$/, ''),
    vatReason: s.vat_exemption_reason ?? '',
    professionals: s.professionals.map((p) => {
      const packs: Record<string, string> = {}
      for (const price of s.packPrices.filter((x) => x.userId === p.userId)) {
        const pack = s.packs.find((x) => x.id === price.packId && x.active)
        if (pack) packs[String(pack.sessions)] = centsToInput(price.totalCents)
      }
      return { userId: p.userId, singlePrice: money(p.singlePriceCents), packs }
    }),
  }
}

/** Estado devolvido pela ação de salvar. */
export type ServiceFormState = {
  ok: boolean
  /** Chave de services.errors.* (erro geral). */
  error: string | null
  /** Campo -> chave de services.errors.*. */
  fieldErrors: Record<string, string>
}

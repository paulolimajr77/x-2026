// 1.33 parte 2 (dono, 08/12): "É o preço do serviço. Ponto." O que o Agendar e a Nova venda recebem
// do servidor, o passo "Profissionais" do serviço e os textos que saem da tela.
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextIntlClientProvider } from 'next-intl'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProfessionalsStep } from '@/components/settings/services/ProfessionalsStep'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import type { PermissionGrant } from '@/lib/permissions/check'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { loadSaleOptions } from '@/lib/sales/read'
import { emptyDraft } from '@/lib/services/schema'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

vi.mock('@/lib/auth/guards', () => ({ getMyPermissions: async () => new Map() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/team/member-name', () => ({ withMemberNames: async (rows: unknown[]) => rows }))
vi.mock('@/lib/supabase/server', () => ({ getSessionUser: async () => ({ id: 'ana' }) }))

const ORG = {
  id: 'b0000000-0000-4000-8000-00000000000b',
  country: 'PT',
  currency: 'EUR',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
} as ActiveOrg

// Banco falso: um serviço de 60 € com pack de 5 por 300 €, e as sobras da 1.10d (o Rui com avulso
// de 120 € e pack de 500 €), que não podem mais chegar à tela.
const ROWS: Record<string, unknown[]> = {
  services: [
    {
      id: 's1',
      name: 'Fisio',
      duration_min: 30,
      is_group_class: false,
      sells_single: true,
      sells_package: true,
      sells_plan: false,
      package_discount_enabled: false,
      plan_sessions_per_week: null,
    },
  ],
  service_packs: [{ id: 'p5', service_id: 's1', sessions: 5, active: true, sort: 0 }],
  service_professionals: [
    { service_id: 's1', user_id: 'ana', single_price_cents: null },
    { service_id: 's1', user_id: 'rui', single_price_cents: 12000 },
  ],
  service_pack_prices: [{ pack_id: 'p5', user_id: 'rui', total_cents: 50000 }],
}

// Preços só saem pela função service_price_list (1.43), com as sobras por profissional que ela ainda
// devolve (kind professional e pack_user) e que a tela não pode usar.
const PRICES = [
  { kind: 'single', service_id: 's1', user_id: null, pack_id: null, cents: 6000 },
  { kind: 'pack', service_id: 's1', user_id: null, pack_id: 'p5', cents: 30000 },
  { kind: 'professional', service_id: 's1', user_id: 'rui', pack_id: null, cents: 12000 },
  { kind: 'pack_user', service_id: 's1', user_id: 'rui', pack_id: 'p5', cents: 50000 },
]

function fakeDb() {
  const orgFilters: unknown[] = []
  const from = (table: string) => {
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: ROWS[table] ?? [], error: null }),
    }
    for (const name of ['select', 'order', 'is']) chain[name] = () => chain
    chain.maybeSingle = async () => ({ data: null, error: null })
    chain.eq = (column: string, value: unknown) => {
      if (column === 'organization_id') orgFilters.push(value)
      return chain
    }
    return chain
  }
  const client = {
    from,
    rpc: async (name: string) => ({
      data: name === 'service_price_list' ? PRICES : [],
      error: null,
    }),
  }
  return { client: client as unknown as SupabaseClient, orgFilters }
}

describe('o que a tela recebe do servidor', () => {
  it('Agendar: o preço do serviço e quem faz, sem preço de ninguém', async () => {
    const { client, orgFilters } = fakeDb()
    const grants = new Map<PermissionKey, PermissionGrant>([
      ['agenda.create', { scope: 'team' } as PermissionGrant],
      ['finance.view', { scope: 'team', level: null }],
    ])
    const options = await loadScheduleOptions(client, ORG, 'ana', grants)
    expect(options?.services[0]).toMatchObject({
      singlePriceCents: 6000,
      professionalIds: ['ana', 'rui'],
    })
    expect(JSON.stringify(options?.services)).not.toContain('12000')
    expect(orgFilters.length).toBeGreaterThan(0)
    expect(new Set(orgFilters)).toEqual(new Set([ORG.id]))
  })

  it('Nova venda: os packs do serviço e quem faz, sem preço de ninguém', async () => {
    const { client, orgFilters } = fakeDb()
    const options = await loadSaleOptions(client, ORG, {
      schedule: true,
      createPatient: false,
      manageLists: false,
    })
    expect(options.services[0].packs).toMatchObject([{ id: 'p5', totalCents: 30000 }])
    expect(options.services[0].professionalRows).toEqual({
      professionals: [{ userId: 'ana' }, { userId: 'rui' }],
    })
    const sent = JSON.stringify(options.services)
    expect(sent).not.toContain('12000')
    expect(sent).not.toContain('50000')
    expect(new Set(orgFilters)).toEqual(new Set([ORG.id]))
  })
})

const HINT = 'Marque quem faz este serviço. Sem ninguém marcado, todos os profissionais fazem.'

describe('passo "Profissionais" do serviço', () => {
  it('só caixas de marcar: nenhum campo de preço, mesmo com avulso e pack', () => {
    // Sobra de preço em variável (não literal): o teste vale com ou sem os campos no tipo.
    const marked = [{ userId: 'rui', singlePrice: '120', packs: { '5': '500' } }]
    const props: ComponentProps<typeof ProfessionalsStep> = {
      draft: {
        ...emptyDraft('PT'),
        sellsPackage: true,
        singlePrice: '60',
        packs: [{ sessions: '5', total: '300', active: true }],
        professionals: marked,
      },
      patch: () => {},
      error: null,
      professionals: [{ id: 'rui', name: 'Rui Lima', left: false }],
      currency: 'EUR',
      locale: 'pt-PT',
    }
    const html = renderToStaticMarkup(
      createElement(
        NextIntlClientProvider,
        { locale: 'pt-PT', messages: ptPT, timeZone: 'Europe/Lisbon' } as ComponentProps<
          typeof NextIntlClientProvider
        >,
        createElement(ProfessionalsStep, props),
      ),
    )
    expect(html).toContain('Rui Lima faz este serviço')
    expect(html).toContain(HINT)
    expect(html).not.toContain('professional-single-')
    expect(html).not.toContain('professional-pack-')
    expect(html).not.toContain('inputMode="decimal"')
  })
})

const at = (messages: object, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      messages,
    )

describe('textos (pt-BR e pt-PT)', () => {
  const both = [
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ] as const

  it.each(both)('%s: a dica do passo é só sobre marcar quem faz', (_locale, messages) => {
    expect(at(messages, 'services.fields.professionals.hint')).toBe(HINT)
  })

  it.each([
    'services.fields.professionals.single',
    'services.fields.professionals.pack',
    'services.fields.professionals.emptyIs',
    'sales.panel.saleProfessional',
    'sales.panel.saleProfessionalHint',
    'sales.panel.summaryProfessional',
    'sales.list.panel.changeProfessional',
    'sales.list.panel.menu.changeProfessionalHint',
    'sales.changeProfessional',
  ])('%s saiu dos dois idiomas', (path) => {
    for (const [locale, messages] of both) {
      expect(at(messages, path), `${path} em ${locale}`).toBeUndefined()
    }
  })
})

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getCountryConfig, type CountryCode } from '@/lib/country'
import {
  PAYMENT_METHOD_GROUP,
  acceptedPaymentMethods,
  groupedPaymentMethods,
} from '@/lib/payment-methods'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const MIGRATION = fileURLToPath(
  new URL('../../supabase/migrations/20261202000400_payment_methods.sql', import.meta.url),
)

// Lê as listas de app.country_payment_methods da migration:
//   when 'BR' then array['pix', ...]::text[]
function readListsFromMigration(): Record<string, string[]> {
  const sql = readFileSync(MIGRATION, 'utf8')
  const start = sql.indexOf('function app.country_payment_methods')
  expect(start, 'função na migration').toBeGreaterThan(-1)
  const block = sql.slice(start, sql.indexOf('$$;', start))
  const lists: Record<string, string[]> = {}
  for (const m of block.matchAll(/when\s+'([A-Z]{2})'\s+then\s+array\[([^\]]*)\]/g)) {
    lists[m[1]] = [...m[2].matchAll(/'([a-z_]+)'/g)].map((k) => k[1])
  }
  return lists
}

describe('formas de pagamento por país', () => {
  it('as listas do banco são iguais às de getCountryConfig', () => {
    const lists = readListsFromMigration()
    for (const c of ['BR', 'PT'] as CountryCode[]) {
      expect(lists[c], c).toEqual([...getCountryConfig(c).paymentMethods])
    }
    expect(Object.keys(lists).sort()).toEqual(['BR', 'PT'])
  })

  it('sem linha = aceita: BR sem linhas aceita as 10', () => {
    expect(acceptedPaymentMethods('BR', [])).toEqual([...getCountryConfig('BR').paymentMethods])
  })

  it('BR com boleto recusado: 9 itens e sem boleto', () => {
    const accepted = acceptedPaymentMethods('BR', [{ method_key: 'boleto', accepted: false }])
    expect(accepted).toHaveLength(9)
    expect(accepted).not.toContain('boleto')
  })

  it('aceitar de novo (accepted = true) mantém a forma', () => {
    expect(acceptedPaymentMethods('BR', [{ method_key: 'boleto', accepted: true }])).toHaveLength(
      10,
    )
  })

  it('linha de forma que não é do país é ignorada', () => {
    const accepted = acceptedPaymentMethods('PT', [
      { method_key: 'pix', accepted: false },
      { method_key: 'mbway', accepted: false },
    ])
    expect(accepted).toHaveLength(7)
    expect(accepted).not.toContain('mbway')
  })

  it('wellhub e totalpass são plataformas; o resto é meio de pagamento', () => {
    expect(PAYMENT_METHOD_GROUP.wellhub).toBe('platforms')
    expect(PAYMENT_METHOD_GROUP.totalpass).toBe('platforms')
    expect(PAYMENT_METHOD_GROUP.pix).toBe('means')
    expect(PAYMENT_METHOD_GROUP.mbway).toBe('means')
  })

  it('groupedPaymentMethods separa por grupo, na ordem do país', () => {
    const g = groupedPaymentMethods(['pix', 'wellhub', 'cash', 'totalpass'])
    expect(g.means).toEqual(['pix', 'cash'])
    expect(g.platforms).toEqual(['wellhub', 'totalpass'])
  })

  it('PT não tem grupo de plataformas', () => {
    expect(groupedPaymentMethods(getCountryConfig('PT').paymentMethods).platforms).toEqual([])
  })

  it('a tela tem texto e descrição nos dois idiomas para cada forma', () => {
    for (const c of ['BR', 'PT'] as const) {
      for (const m of getCountryConfig(c).paymentMethods) {
        for (const msgs of [ptBR, ptPT]) {
          const hints = msgs.paymentSettings.hints as Record<string, string>
          expect(hints[m], m).toBeTruthy()
        }
      }
    }
  })
})

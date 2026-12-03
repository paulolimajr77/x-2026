import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getCountryConfig, type CountryCode } from '@/lib/country'
import {
  PAYMENT_METHOD_GROUP,
  acceptedPaymentMethods,
  clinicPaymentMethods,
  groupedPaymentMethods,
  isDefaultNameOfAnother,
  parsePaymentMethodName,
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
    const g = groupedPaymentMethods(clinicPaymentMethods('BR', []))
    expect(g.means.map((m) => m.key).slice(0, 2)).toEqual(['pix', 'cash'])
    expect(g.platforms.map((m) => m.key)).toEqual(['wellhub', 'totalpass'])
  })

  it('PT não tem grupo de plataformas', () => {
    expect(groupedPaymentMethods(clinicPaymentMethods('PT', [])).platforms).toEqual([])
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

const CHEQUE = 'custom_00000000000000aa'
const VALE = 'custom_00000000000000bb'
const row = (method_key: string, name: string | null, accepted = true) => ({
  method_key,
  name,
  accepted,
})

describe('formas de pagamento próprias', () => {
  it('forma própria ligada aparece no fim, no grupo de meios, e nas aceitas', () => {
    const rows = [row(CHEQUE, 'Cheque')]
    const all = clinicPaymentMethods('BR', rows)
    expect(all).toHaveLength(11)
    expect(all.at(-1)).toEqual({
      key: CHEQUE,
      name: 'Cheque',
      accepted: true,
      custom: true,
      group: 'means',
    })
    expect(acceptedPaymentMethods('BR', rows).at(-1)).toBe(CHEQUE)
  })

  it('desligada: sai das aceitas e continua na lista completa', () => {
    const rows = [row(CHEQUE, 'Cheque', false)]
    expect(acceptedPaymentMethods('BR', rows)).not.toContain(CHEQUE)
    expect(clinicPaymentMethods('BR', rows).at(-1)).toMatchObject({ key: CHEQUE, accepted: false })
  })

  it('as próprias vêm por nome, depois das do país', () => {
    const all = clinicPaymentMethods('PT', [row(CHEQUE, 'Vale'), row(VALE, 'Árvore')])
    expect(all.slice(-2).map((m) => m.name)).toEqual(['Árvore', 'Vale'])
  })

  it('name numa forma do país substitui o rótulo, sem mudar de lugar', () => {
    const all = clinicPaymentMethods('BR', [row('pix', 'Pix da clínica', false)])
    expect(all[0]).toEqual({
      key: 'pix',
      name: 'Pix da clínica',
      accepted: false,
      custom: false,
      group: 'means',
    })
    expect(all[1]).toMatchObject({ key: 'cash', name: null, accepted: true })
  })

  it('linha de chave inválida ou própria sem nome é ignorada', () => {
    const rows = [
      row('custom_x', 'X'),
      row('mbway', 'MB'),
      row('custom_00000000000000AA', 'Maiúscula'),
      row(CHEQUE, null),
    ]
    expect(clinicPaymentMethods('BR', rows)).toHaveLength(10)
    expect(acceptedPaymentMethods('BR', rows)).toHaveLength(10)
  })

  it('nome vazio, só espaços ou com 41 caracteres é recusado; 40 passa, sem sobras', () => {
    expect(parsePaymentMethodName('')).toBeNull()
    expect(parsePaymentMethodName('   ')).toBeNull()
    expect(parsePaymentMethodName('a'.repeat(41))).toBeNull()
    expect(parsePaymentMethodName('a\nb')).toBeNull()
    expect(parsePaymentMethodName(12)).toBeNull()
    expect(parsePaymentMethodName('a'.repeat(40))).toBe('a'.repeat(40))
    expect(parsePaymentMethodName('  Cheque  ')).toBe('Cheque')
    // o banco conta caracteres, não unidades UTF-16
    expect(parsePaymentMethodName('💳'.repeat(40))).not.toBeNull()
  })

  it('o nome não pode repetir o nome padrão de OUTRA forma do país', () => {
    const defaults = { pix: 'Pix', cash: 'Dinheiro' }
    expect(isDefaultNameOfAnother('dinheiro', null, defaults)).toBe(true)
    expect(isDefaultNameOfAnother('DINHEIRO', 'pix', defaults)).toBe(true)
    expect(isDefaultNameOfAnother('Pix', 'pix', defaults)).toBe(false)
    expect(isDefaultNameOfAnother('Cheque', null, defaults)).toBe(false)
  })
})

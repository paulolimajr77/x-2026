// Documento fiscal mascarado para listagens e links: mostra só o necessário e nunca lança.
import type { TaxIdKind } from '../country/tax-id'

const clean = (value: string) => value.replace(/[\s.\-/]/g, '')

export function maskTaxId(value: string, kind: TaxIdKind): string {
  if (typeof value !== 'string') return '***'
  const bare = clean(value)
  if (bare === '') return ''
  switch (kind) {
    case 'cpf': {
      if (!/^\d{11}$/.test(bare)) return '***'
      return `***.${bare.slice(3, 6)}.${bare.slice(6, 9)}-**`
    }
    case 'nif': {
      if (!/^\d{9}$/.test(bare)) return '***'
      return `***${bare.slice(3, 6)}***`
    }
    case 'cnpj': {
      const upper = bare.toUpperCase()
      if (!/^[A-Z\d]{12}\d{2}$/.test(upper)) return '***'
      return `**.***.***/${upper.slice(8, 12)}-**`
    }
    default:
      return '***'
  }
}

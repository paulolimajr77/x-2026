// Documento fiscal mascarado para listagens e links: mostra só o necessário e nunca lança.
import type { TaxIdKind } from '../country/tax-id'

export function maskTaxId(value: string, kind: TaxIdKind): string {
  throw new Error('not_implemented')
}

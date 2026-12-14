// Endereço do contato. Celular do Brasil tem duas grafias (com e sem o nono dígito): a canônica é
// a com o 9. canonicalPhone/phoneVariants espelham app.phone_variants (migration 20261212000900).
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import type { Address, AddressKind } from './types'

const TYPED = /^\+[\d\s().\-/]+$/
const E164 = /^\+[1-9][0-9]{7,14}$/
const BR_8 = /^\+55([1-9][0-9])([6-9][0-9]{7})$/
// Só tira o 9 se o resto começa em 6–9: 9 grudado num fixo geraria o fixo de outra pessoa.
const BR_9 = /^\+55([1-9][0-9])(9[6-9][0-9]{7})$/

/** Canônica primeiro. Fixo BR e outros países: só a própria grafia. */
export function phoneVariants(e164: string): string[] {
  const eight = BR_8.exec(e164)
  if (eight) return [`+55${eight[1]}9${eight[2]}`, e164]
  const nine = BR_9.exec(e164)
  if (nine) return [e164, `+55${nine[1]}${nine[2]!.slice(1)}`]
  return [e164]
}

export function canonicalPhone(e164: string): string {
  return phoneVariants(e164)[0]!
}

/** Texto do provedor -> endereço válido, ou null. Telefone precisa do "+" (não há país padrão). */
export function toAddress(kind: AddressKind, raw: string): Address | null {
  const typed = raw.trim()
  if (kind !== 'phone') {
    return typed.length >= 1 && typed.length <= 200 ? { kind, value: typed } : null
  }
  if (!TYPED.test(typed)) return null
  const parsed = parsePhoneNumberFromString(typed)
  if (!parsed?.isPossible() || !E164.test(parsed.number)) return null
  return { kind, value: canonicalPhone(parsed.number) }
}

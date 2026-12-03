// Telefone do paciente: guardado em E.164, mostrado no formato nacional de quem é o número.
// Módulo puro (serve ao servidor, à tela e aos testes).
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import type { CountryCode } from '@/lib/country'

// Só dígitos e a pontuação de telefone: "912 345 678 ramal 2" não vira um número.
const TYPED = /^\+?[\d\s().\-/]+$/
// A mesma regra das colunas do banco.
const E164 = /^\+[1-9][0-9]{7,14}$/

/** Número digitado -> E.164 (+351912345678), ou null. Sem "+", vale o país informado. */
export function normalizePhone(raw: string, defaultCountry: CountryCode): string | null {
  const typed = raw.trim()
  if (!TYPED.test(typed)) return null
  const parsed = parsePhoneNumberFromString(typed, defaultCountry)
  if (!parsed?.isValid() || !E164.test(parsed.number)) return null
  return parsed.number
}

/** E.164 -> formato nacional ("912 345 678"). O que não reconhece volta como veio. */
export function formatPhone(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164)
  return parsed?.isValid() ? parsed.formatNational() : e164
}

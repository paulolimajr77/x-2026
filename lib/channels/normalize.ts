// Normalização do que chega dos provedores (hora e id da mensagem). Puro.
const MIN_MS = Date.UTC(2000, 0, 1)
const DAY_MS = 86_400_000

/** Segundos, ms ou ns (número ou texto) ou Date -> Date. Ausente, lixo, antes de 2000 ou >1 dia no futuro: `now`. */
export function normalizeSentAt(value: unknown, now: Date): Date {
  let ms: number
  if (value instanceof Date) {
    ms = value.getTime()
  } else if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
    const n = Number(value)
    ms = n >= 1e17 ? n / 1e6 : n >= 1e11 ? n : n * 1000
  } else {
    return now
  }
  if (!Number.isFinite(ms) || ms < MIN_MS || ms > now.getTime() + DAY_MS) return now
  return new Date(ms)
}

/** Id da mensagem em qualquer forma comum ({_serialized}, {id: ...} até 3 níveis). Vazio ou >200: null. */
export function extractExternalId(value: unknown, depth = 0): string | null {
  if (typeof value === 'number')
    return Number.isFinite(value) ? extractExternalId(String(value)) : null
  if (typeof value === 'string') {
    const id = value.trim()
    return id && id.length <= 200 ? id : null
  }
  if (value && typeof value === 'object' && depth <= 2) {
    const o = value as { _serialized?: unknown; id?: unknown; key?: unknown }
    return typeof o._serialized === 'string'
      ? extractExternalId(o._serialized)
      : extractExternalId(o.id ?? o.key, depth + 1)
  }
  return null
}

/** Id composto do WhatsApp ("false_55...@c.us_3EB0ABC"): o inteiro e a ponta. */
export function externalIdForms(id: string): string[] {
  const tail = id.slice(id.lastIndexOf('_') + 1)
  return tail && tail !== id ? [id, tail] : [id]
}

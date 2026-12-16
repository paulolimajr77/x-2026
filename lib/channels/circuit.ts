// Disjuntor do número (porte de lib/channels/health/circuit.ts do Deskcomm): muito bloqueio ou
// pouca resposta na janela segura os envios; passada a espera e com os números de volta ao
// normal, solta sozinho. A retenção de número novo (go-live) do Deskcomm não veio.
export const HEALTH_DEFAULTS = {
  healthWindowMs: 6 * 3_600_000,
  blockRateThreshold: 0.1,
  blockRateMinSends: 10,
  /** 0 = a taxa de resposta não segura. */
  responseRateFloor: 0,
  responseRateMinSends: 20,
  healthCooldownMs: 3_600_000,
}
export type HealthKnobs = typeof HEALTH_DEFAULTS

export type SessionRates = {
  total_sends: number
  blocked_sends: number
  sent_leads: number
  responded_leads: number
}

export type HoldReason = 'block_rate' | 'response_rate'

/** Os limiares do canal (mesmo jsonb do ritmo; a faixa de cada um é conferida no banco). */
export function healthKnobs(protection: unknown): HealthKnobs {
  const stored = (protection ?? {}) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(HEALTH_DEFAULTS).map(([key, fallback]) => [
      key,
      typeof stored[key] === 'number' ? stored[key] : fallback,
    ]),
  ) as HealthKnobs
}

/** Por que segurar, ou null se o número está bem. */
export function degradation(rates: SessionRates, k: HealthKnobs): HoldReason | null {
  if (
    rates.total_sends >= k.blockRateMinSends &&
    rates.blocked_sends / rates.total_sends >= k.blockRateThreshold
  ) {
    return 'block_rate'
  }
  if (
    k.responseRateFloor > 0 &&
    rates.sent_leads >= k.responseRateMinSends &&
    rates.responded_leads / rates.sent_leads < k.responseRateFloor
  ) {
    return 'response_rate'
  }
  return null
}

export async function healthTick(
  deps: {
    rates: (channelId: string, windowMs: number) => Promise<SessionRates>
    setHealth: (channelId: string, reason: HoldReason | null, cooldownMs: number) => Promise<void>
  },
  channels: {
    channel_id: string
    protection: unknown
    health_hold_reason: string | null
    health_hold_until: string | null
  }[],
  options: { log: (entry: object) => void; now?: number },
): Promise<void> {
  const { log, now = Date.now() } = options
  for (const channel of channels) {
    const id = channel.channel_id
    try {
      const knobs = healthKnobs(channel.protection)
      const held = channel.health_hold_reason !== null
      // Na espera não há o que medir: a retenção só sai depois dela.
      if (held && Date.parse(channel.health_hold_until ?? '') > now) continue
      const reason = degradation(await deps.rates(id, knobs.healthWindowMs), knobs)
      if (held === (reason !== null)) continue
      await deps.setHealth(id, reason, knobs.healthCooldownMs)
      log({ event: reason ? 'channel_held' : 'channel_released', channel_id: id, reason })
    } catch {
      log({ event: 'channel_health_failed', channel_id: id })
    }
  }
}

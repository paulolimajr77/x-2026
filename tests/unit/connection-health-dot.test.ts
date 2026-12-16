import { describe, expect, it } from 'vitest'
import { overallHealth } from '@/lib/channels/connection-health'

const row = (status: string, extra = {}) => ({
  status,
  restricted_at: null,
  restricted_code: null,
  health_hold_reason: null,
  ...extra,
})
const restricted = { restricted_at: new Date().toISOString(), restricted_code: '463' }

describe('saúde geral das conexões', () => {
  it('o pior número manda', () => {
    expect(overallHealth([])).toBe('none')
    expect(overallHealth([row('connected')])).toBe('connected')
    expect(overallHealth([row('connected'), row('connecting')])).toBe('connecting')
    expect(overallHealth([row('connecting'), row('disconnected')])).toBe('down')
    expect(overallHealth([row('error')])).toBe('down')
  })
  it('conectado mas restrito ou retido é atenção', () => {
    expect(overallHealth([row('connected', restricted)])).toBe('attention')
    expect(overallHealth([row('connected', { health_hold_reason: 'block_rate' })])).toBe(
      'attention',
    )
  })
})

import { describe, expect, it } from 'vitest'
import { estadoDoAgente } from '@/lib/ai/agents/no-ar'

describe('estadoDoAgente', () => {
  const publicado = { published_version_id: 'v1', paused_at: null, archived_at: null }

  it('no ar só quando publicado, sem pausa e sem arquivo', () => {
    expect(estadoDoAgente(publicado)).toBe('no_ar')
    expect(estadoDoAgente({ ...publicado, published_version_id: null })).toBe('parado')
    expect(estadoDoAgente({ ...publicado, paused_at: '2026-12-14T00:00:00Z' })).toBe('parado')
    expect(estadoDoAgente({ ...publicado, archived_at: '2026-12-14T00:00:00Z' })).toBe('arquivado')
  })
})

import { describe, expect, it } from 'vitest'
import { safeNextPath } from '@/lib/auth/redirect'

describe('safeNextPath (sem open redirect)', () => {
  it('aceita caminho relativo da mesma origem, com busca e âncora', () => {
    expect(safeNextPath('/agenda')).toBe('/agenda')
    expect(safeNextPath('/pacientes?id=1#ficha')).toBe('/pacientes?id=1#ficha')
    expect(safeNextPath('/')).toBe('/')
  })

  it('cai em / para valor ausente ou que não é texto', () => {
    expect(safeNextPath(null)).toBe('/')
    expect(safeNextPath(undefined)).toBe('/')
    expect(safeNextPath('')).toBe('/')
    expect(safeNextPath(42)).toBe('/')
  })

  it('recusa URL absoluta, protocolo relativo e truques com barra invertida', () => {
    for (const bad of [
      'https://evil.example/x',
      'http:/evil.example',
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      '/\\/evil.example',
      'javascript:alert(1)',
      'agenda',
      '/%0d%0aSet-Cookie:x',
      '/\tevil',
      ' //evil.example',
    ]) {
      expect(safeNextPath(bad), bad).toBe('/')
    }
  })

  it('não volta para as próprias telas de entrada (evita laço)', () => {
    expect(safeNextPath('/login')).toBe('/')
    expect(safeNextPath('/auth/callback?code=x')).toBe('/')
  })
})

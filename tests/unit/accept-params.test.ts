import { describe, expect, it } from 'vitest'
import { acceptPath, parseAcceptParams } from '@/lib/auth/accept-params'

const ORG = 'a1510000-0000-4000-8000-00000000000a'

describe('parâmetros do link de e-mail', () => {
  it('lê a clínica do convite', () => {
    expect(parseAcceptParams('abc', 'invite', ORG)).toEqual({
      tokenHash: 'abc',
      type: 'invite',
      org: ORG,
    })
  })

  it('sem clínica ou com valor estranho, nenhuma clínica', () => {
    expect(parseAcceptParams('abc', 'recovery')?.org).toBeNull()
    expect(parseAcceptParams('abc', 'invite', "x' or 1=1")?.org).toBeNull()
    expect(parseAcceptParams('abc', 'invite', [ORG, ORG])?.org).toBeNull()
  })

  it('monta o caminho do link com a clínica', () => {
    expect(acceptPath('abc', 'magiclink', ORG)).toBe(
      `/auth/accept?token_hash=abc&type=magiclink&org=${ORG}`,
    )
    expect(acceptPath('abc', 'recovery')).toBe('/auth/accept?token_hash=abc&type=recovery')
  })
})

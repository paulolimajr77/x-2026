import { describe, expect, it } from 'vitest'
import { identifyForTurn, type PatientCandidate } from '@/lib/contacts/identify'

const maria: PatientCandidate = { patientId: 'p1', relation: 'self', firstName: 'Maria' }
const pedro: PatientCandidate = { patientId: 'p2', relation: 'dependent', firstName: 'Pedro' }

describe('identifyForTurn', () => {
  it('um candidato: ele, mesmo sem assunto escolhido', () => {
    expect(identifyForTurn([maria], null)).toEqual({ kind: 'single', patientId: 'p1' })
    expect(identifyForTurn([maria], 'p9')).toEqual({ kind: 'single', patientId: 'p1' })
  })

  it('vários e o assunto entre eles: o assunto', () => {
    expect(identifyForTurn([maria, pedro], 'p2')).toEqual({ kind: 'single', patientId: 'p2' })
  })

  it('vários sem escolha (ou assunto que já não é candidato): perguntar', () => {
    const ask = { kind: 'ask_whom', options: [maria, pedro] }
    expect(identifyForTurn([maria, pedro], null)).toEqual(ask)
    expect(identifyForTurn([maria, pedro], 'p9')).toEqual(ask)
  })

  it('nenhum: desconhecido', () => {
    expect(identifyForTurn([], null)).toEqual({ kind: 'unknown' })
    expect(identifyForTurn([], 'p1')).toEqual({ kind: 'unknown' })
  })
})

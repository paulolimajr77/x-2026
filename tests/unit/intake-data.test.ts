// O que o paciente envia pelo link (1.12): só a lista branca sai da validação, vazio não vira
// "apagar", e a mensagem do convite sempre leva o link.
import { describe, expect, it } from 'vitest'
import { fillIntakeMessage, parseIntake } from '@/lib/patients/intake-data'

const TODAY = '2026-12-07'
const pt = (fields: Record<string, string>) => parseIntake('PT', TODAY, fields)

describe('parseIntake', () => {
  it('devolve só o que foi preenchido, com os nomes das colunas', () => {
    expect(
      pt({
        birth_date: '1990-05-04',
        tax_id: '123 456 789',
        city: '',
        emergency_name: ' Rui ',
        emergency_phone: '910 000 099',
      }),
    ).toEqual({
      ok: true,
      data: {
        birth_date: '1990-05-04',
        tax_id: '123456789',
        emergency_name: 'Rui',
        emergency_phone_e164: '+351910000099',
      },
    })
  })

  it('ignora nome, telefone, seguro, situação e clínica mesmo que venham no pedido', () => {
    const result = pt({
      city: 'Porto',
      full_name: 'Outro Nome',
      phone: '911111111',
      phone_e164: '+351999999999',
      insurance_id: 'c0000000-0000-4000-8000-00000000000c',
      insurance_number: '999',
      status: 'inactive',
      organization_id: 'c0000000-0000-4000-8000-00000000000c',
    })
    expect(result).toEqual({ ok: true, data: { city: 'Porto' } })
  })

  it('não inventa género nem tipo de faturação que o paciente não escolheu', () => {
    expect(pt({ city: 'Porto', gender: '', billing_kind: 'person' })).toEqual({
      ok: true,
      data: { city: 'Porto' },
    })
    expect(pt({ gender: 'female', billing_name: 'Ana', billing_kind: 'person' })).toEqual({
      ok: true,
      data: { gender: 'female', billing_name: 'Ana', billing_kind: 'person' },
    })
  })

  it('aponta o campo errado', () => {
    expect(pt({ tax_id: '111', email: 'x', birth_date: '2030-01-01' })).toEqual({
      ok: false,
      error: 'review',
      fieldErrors: {
        tax_id: 'invalidTaxId',
        email: 'invalidEmail',
        birth_date: 'invalidBirthDate',
      },
    })
    expect(pt({ emergency_phone: 'abc' })).toMatchObject({
      ok: false,
      fieldErrors: { emergency_phone: 'invalidPhone' },
    })
  })

  it('envio sem nada preenchido é recusado (não gasta o link)', () => {
    expect(pt({ city: '   ', billing_kind: 'company' })).toEqual({
      ok: false,
      error: 'empty',
      fieldErrors: {},
    })
  })

  it('no Brasil o documento é o CPF', () => {
    expect(parseIntake('BR', TODAY, { tax_id: '529.982.247-25' })).toEqual({
      ok: true,
      data: { tax_id: '52998224725' },
    })
  })
})

describe('fillIntakeMessage', () => {
  const vars = { paciente: 'Maria', clinica: 'Clínica Sol', link: 'https://x.test/c/abc' }

  it('troca as três variáveis, todas as vezes', () => {
    expect(fillIntakeMessage('Olá, {paciente}! {clinica}: {link} ({paciente})', vars)).toBe(
      'Olá, Maria! Clínica Sol: https://x.test/c/abc (Maria)',
    )
  })

  it('mensagem sem {link} ganha o link no fim', () => {
    expect(fillIntakeMessage('Olá, {paciente}', vars)).toBe('Olá, Maria\nhttps://x.test/c/abc')
  })

  it('não troca de novo o que veio de dentro de um valor', () => {
    expect(fillIntakeMessage('{paciente} {link}', { ...vars, paciente: '{clinica}' })).toBe(
      '{clinica} https://x.test/c/abc',
    )
  })
})

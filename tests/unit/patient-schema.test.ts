import { describe, expect, it } from 'vitest'
import {
  fullPatientSchema,
  isMinor,
  quickPatientSchema,
  sortChannels,
  type LeadChannel,
} from '@/lib/patients/schema'

const TODAY = '2027-05-31'

const errorsOf = (result: {
  success: boolean
  error?: { issues: { path: PropertyKey[]; message: string }[] }
}) => Object.fromEntries((result.error?.issues ?? []).map((i) => [String(i.path[0]), i.message]))

const quick = { full_name: 'Maria Silva', phone: '912 345 678' }

describe('isMinor', () => {
  it('menor de 18 anos na data de hoje', () => {
    expect(isMinor('2010-06-01', TODAY)).toBe(true)
    expect(isMinor('2009-05-31', TODAY)).toBe(false)
    expect(isMinor('2009-06-01', TODAY)).toBe(true)
  })

  it('quem nasceu em 29/02 faz anos em 01/03 nos anos comuns', () => {
    expect(isMinor('2008-02-29', '2026-02-28')).toBe(true)
    expect(isMinor('2008-02-29', '2026-03-01')).toBe(false)
  })

  it('sem data, não é tratado como menor', () => {
    expect(isMinor('', TODAY)).toBe(false)
  })
})

describe('cadastro rápido', () => {
  it('aceita nome e telefone e devolve as colunas do banco', () => {
    const result = quickPatientSchema('PT').parse({ ...quick, preferred_name: '  ' })
    expect(result).toEqual({
      full_name: 'Maria Silva',
      preferred_name: null,
      phone_e164: '+351912345678',
      chief_complaint: null,
    })
  })

  it.each([
    [{ ...quick, full_name: '' }, 'full_name', 'nameRequired'],
    [{ ...quick, full_name: ' M ' }, 'full_name', 'nameRequired'],
    [{ ...quick, full_name: 'x'.repeat(121) }, 'full_name', 'tooLong'],
    [{ ...quick, phone: '' }, 'phone', 'phoneRequired'],
    [{ ...quick, phone: '123' }, 'phone', 'invalidPhone'],
    [{ ...quick, preferred_name: 'x'.repeat(61) }, 'preferred_name', 'tooLong'],
    [{ ...quick, chief_complaint: 'x'.repeat(501) }, 'chief_complaint', 'tooLong'],
  ])('recusa %j', (input, field, key) => {
    const result = quickPatientSchema('PT').safeParse(input)
    expect(result.success).toBe(false)
    expect(errorsOf(result)[field]).toBe(key)
  })
})

describe('cadastro completo', () => {
  const pt = () => fullPatientSchema('PT', TODAY)
  const br = () => fullPatientSchema('BR', TODAY)
  const brQuick = { full_name: 'Maria Silva', phone: '(11) 96123-4567' }
  const ID = 'c0000000-0000-4000-8000-00000000000c'

  it('só com os 4 campos rápidos já vale, com os padrões', () => {
    const row = pt().parse(quick)
    expect(row).toMatchObject({
      uses_social_name: false,
      gender: 'undisclosed',
      billing_kind: 'person',
      tax_id: null,
      birth_date: null,
      origin_channel_id: null,
      insurance_id: null,
      responsible_patient_id: null,
      responsible_relationship: null,
      guardian_consent: false,
    })
  })

  it('NIF inválido é recusado em clínica PT; o válido é guardado sem espaços', () => {
    expect(errorsOf(pt().safeParse({ ...quick, tax_id: '123456788' })).tax_id).toBe('invalidTaxId')
    expect(pt().parse({ ...quick, tax_id: '123 456 789' }).tax_id).toBe('123456789')
  })

  it('clínica BR confere CPF do paciente e CNPJ de quem paga como empresa', () => {
    expect(errorsOf(br().safeParse({ ...brQuick, tax_id: '123456789' })).tax_id).toBe(
      'invalidTaxId',
    )
    expect(br().parse({ ...brQuick, tax_id: '529.982.247-25' }).tax_id).toBe('52998224725')
    const company = { ...brQuick, billing_kind: 'company', billing_name: 'Empresa Ltda' }
    expect(
      errorsOf(br().safeParse({ ...company, billing_tax_id: '529.982.247-25' })).billing_tax_id,
    ).toBe('invalidTaxId')
    expect(br().parse({ ...company, billing_tax_id: '11.222.333/0001-81' }).billing_tax_id).toBe(
      '11222333000181',
    )
  })

  it('pessoa jurídica não guarda telefone nem nascimento de quem paga', () => {
    const row = br().parse({
      ...brQuick,
      billing_kind: 'company',
      billing_phone: '(11) 96123-4567',
      billing_birth_date: '1990-01-01',
    })
    expect(row.billing_phone_e164).toBeNull()
    expect(row.billing_birth_date).toBeNull()
  })

  it.each([
    [{ birth_date: '2027-06-01' }, 'birth_date', 'invalidBirthDate'],
    [{ birth_date: '1899-12-31' }, 'birth_date', 'invalidBirthDate'],
    [{ birth_date: '2027-02-30' }, 'birth_date', 'invalidBirthDate'],
    [{ email: 'a@' }, 'email', 'invalidEmail'],
    [{ postal_code: '01310-100' }, 'postal_code', 'invalidPostalCode'],
    [{ emergency_phone: '12' }, 'emergency_phone', 'invalidPhone'],
    [{ gender: 'x' }, 'gender', 'invalidValue'],
    [{ insurance_id: 'abc' }, 'insurance_id', 'invalidReference'],
    [{ responsible_patient_id: ID }, 'responsible_relationship', 'relationshipRequired'],
  ])('recusa %j em PT', (extra, field, key) => {
    expect(errorsOf(pt().safeParse({ ...quick, ...extra }))[field]).toBe(key)
  })

  it('parentesco sem responsável é descartado', () => {
    expect(
      pt().parse({ ...quick, responsible_relationship: 'parent' }).responsible_relationship,
    ).toBeNull()
  })

  it('"Indicado por" só vale junto de um canal de origem', () => {
    expect(pt().parse({ ...quick, referred_by_patient_id: ID }).referred_by_patient_id).toBeNull()
    expect(
      pt().parse({ ...quick, origin_channel_id: ID, referred_by_patient_id: ID })
        .referred_by_patient_id,
    ).toBe(ID)
  })
})

describe('ordem dos canais', () => {
  it('os padrões na ordem do app, depois os da clínica', () => {
    const channel = (default_key: LeadChannel['default_key'], name: string | null) => ({
      id: default_key ?? name!,
      default_key,
      name,
      archived_at: null,
    })
    const sorted = sortChannels([
      channel(null, 'Feira'),
      channel('google', null),
      channel(null, 'Panfleto'),
      channel('whatsapp', null),
    ])
    expect(sorted.map((c) => c.id)).toEqual(['whatsapp', 'google', 'Feira', 'Panfleto'])
  })
})

describe('número do seguro (1.10c)', () => {
  const pt = () => fullPatientSchema('PT', TODAY)
  const INS = 'c0000000-0000-4000-8000-0000000000aa'

  it('com seguro escolhido, o número é guardado aparado', () => {
    expect(
      pt().parse({ ...quick, insurance_id: INS, insurance_number: '  AB 123.456/7-8 ' })
        .insurance_number,
    ).toBe('AB 123.456/7-8')
  })

  it('sem seguro o número é descartado (o banco recusaria)', () => {
    expect(pt().parse({ ...quick, insurance_number: '123' }).insurance_number).toBeNull()
  })

  it('caractere fora da lista ou mais de 40 é recusado', () => {
    expect(
      errorsOf(pt().safeParse({ ...quick, insurance_id: INS, insurance_number: 'abc$%' }))
        .insurance_number,
    ).toBe('insuranceNumberInvalid')
    expect(
      errorsOf(pt().safeParse({ ...quick, insurance_id: INS, insurance_number: '1'.repeat(41) }))
        .insurance_number,
    ).toBe('insuranceNumberInvalid')
  })
})

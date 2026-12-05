import { describe, expect, it } from 'vitest'
import {
  maskTaxId,
  rejectedReportCsv,
  validateRows,
  type ImportedPatient,
  type RawRow,
  type ReviewRow,
  type ValidateContext,
} from '@/lib/import/validate'

function makeCtx(overrides: Partial<ValidateContext> = {}): ValidateContext {
  return {
    country: 'PT',
    todayISO: '2027-03-10',
    channels: [
      { id: 'ch-ig', name: 'Instagram' },
      { id: 'ch-ind', name: 'Indicação' },
    ],
    existingTaxIds: new Set<string>(),
    existingNamePhones: new Set<string>(),
    ...overrides,
  }
}

function one(values: RawRow['values'], ctx: ValidateContext = makeCtx()): ReviewRow {
  return validateRows([{ line: 2, values }], ctx)[0]
}

describe('validateRows', () => {
  it('linha completa e válida vira ready com o paciente normalizado', () => {
    const row = one({
      name: '  Ana   Silva ',
      phone: '912 345 678',
      email: 'ANA@EXEMPLO.PT',
      tax_id: '123 456 789',
      birth_date: '25/03/1988',
      origin: 'instagram',
      gender: 'Feminino',
      status: 'Inativa',
    })
    expect(row.status).toBe('ready')
    expect(row.errors).toEqual([])
    expect(row.warnings).toEqual([])
    expect(row.patient).toMatchObject({
      full_name: 'Ana Silva',
      phone_e164: '+351912345678',
      email: 'ana@exemplo.pt',
      tax_id: '123456789',
      birth_date: '1988-03-25',
      origin_channel_id: 'ch-ig',
      gender: 'female',
      active: false,
    })
  })

  it('junta todos os erros na ordem da tabela de regras', () => {
    const row = one({ name: 'Rui', phone: '12345', email: 'rui@', tax_id: '123456780' })
    expect(row.errors).toEqual(['invalid_phone', 'invalid_tax_id', 'invalid_email'])
    expect(row.status).toBe('error')
  })

  it('linha vazia acusa nome e telefone ausentes', () => {
    const row = one({})
    expect(row.errors).toEqual(['missing_name', 'missing_phone'])
    expect(row.patient.full_name).toBe('')
  })

  it('aceita as datas válidas e recusa as inválidas ou futuras', () => {
    const birth = (value: string) => one({ name: 'Ana', phone: '912345678', birth_date: value })
    expect(birth('31/02/1990').errors).toEqual(['invalid_date'])
    expect(birth('1990-02-28').patient.birth_date).toBe('1990-02-28')
    expect(birth('5/1/1990').patient.birth_date).toBe('1990-01-05')
    expect(birth('2027-03-11').errors).toEqual(['invalid_date'])
    expect(birth('1990/02/28').errors).toEqual(['invalid_date'])
  })

  it('avisa origem, gênero e situação desconhecidos', () => {
    const origin = one({ name: 'Ana', phone: '912345678', origin: 'TikTok' })
    expect(origin.status).toBe('warning')
    expect(origin.warnings).toEqual(['unknown_origin'])
    expect(origin.patient.origin_channel_id).toBeNull()

    expect(
      one({ name: 'Ana', phone: '912345678', origin: 'indicacao' }).patient.origin_channel_id,
    ).toBe('ch-ind')

    const genderStatus = one({ name: 'Ana', phone: '912345678', gender: 'xyz', status: 'pendente' })
    expect(genderStatus.warnings).toEqual(['unknown_gender', 'unknown_status'])
    expect(genderStatus.patient.gender).toBe('undisclosed')
    expect(genderStatus.patient.active).toBe(true)
  })

  it('marca como duplicate o documento repetido no mesmo arquivo', () => {
    const rows = validateRows(
      [
        { line: 2, values: { name: 'Ana', phone: '912345678', tax_id: '123456789' } },
        { line: 3, values: { name: 'Rui', phone: '913456789', tax_id: '123 456 789' } },
      ],
      makeCtx(),
    )
    expect(rows[0].status).toBe('ready')
    expect(rows[1].status).toBe('duplicate')
  })

  it('marca como duplicate o par nome+telefone repetido no mesmo arquivo', () => {
    const rows = validateRows(
      [
        { line: 2, values: { name: 'João Sousa', phone: '912345678' } },
        { line: 3, values: { name: 'joao  SOUSA', phone: '+351 912 345 678' } },
      ],
      makeCtx(),
    )
    expect(rows[0].status).toBe('ready')
    expect(rows[1].status).toBe('duplicate')
  })

  it('linha com erro não conta como repetição para as seguintes', () => {
    const rows = validateRows(
      [
        {
          line: 2,
          values: { name: 'Ana', phone: '912345678', email: 'x', tax_id: '123456789' },
        },
        { line: 3, values: { name: 'Rui', phone: '913456789', tax_id: '123456789' } },
      ],
      makeCtx(),
    )
    expect(rows[0].status).toBe('error')
    expect(rows[1].status).toBe('ready')
  })

  it('confere os conjuntos do banco', () => {
    expect(
      one(
        { name: 'Ana', phone: '912345678', tax_id: '123456789' },
        makeCtx({ existingTaxIds: new Set(['123456789']) }),
      ).status,
    ).toBe('duplicate')

    expect(
      one(
        { name: 'Maria Costa', phone: '912345678' },
        makeCtx({ existingNamePhones: new Set(['maria costa|+351912345678']) }),
      ).status,
    ).toBe('duplicate')
  })

  it('erro prevalece sobre repetição', () => {
    const row = one(
      { name: 'Ana', phone: '12345', tax_id: '123456789' },
      makeCtx({ existingTaxIds: new Set(['123456789']) }),
    )
    expect(row.status).toBe('error')
  })

  it('valida CPF e telefone do Brasil', () => {
    const br = makeCtx({ country: 'BR' })
    expect(
      one({ name: 'Bia', phone: '(11) 98765-4321', tax_id: '529.982.247-25' }, br).patient,
    ).toMatchObject({ phone_e164: '+5511987654321', tax_id: '52998224725' })

    expect(
      one({ name: 'Bia', phone: '(11) 98765-4321', tax_id: '529.982.247-24' }, br).errors,
    ).toEqual(['invalid_tax_id'])
  })

  it('limita o tamanho do nome e da queixa', () => {
    expect(one({ name: 'a'.repeat(121), phone: '912345678' }).errors).toEqual(['name_too_long'])
    expect(
      one({ name: 'Ana', phone: '912345678', chief_complaint: 'x'.repeat(501) }).errors,
    ).toEqual(['complaint_too_long'])
  })
})

const patient: ImportedPatient = {
  full_name: 'Ana Silva',
  phone_e164: '+351912345678',
  email: null,
  tax_id: null,
  birth_date: null,
  gender: 'undisclosed',
  occupation: null,
  postal_code: null,
  street: null,
  street_number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
  origin_channel_id: null,
  active: true,
  chief_complaint: null,
}

describe('rejectedReportCsv', () => {
  it('lista só as linhas com erro ou repetidas, na ordem recebida', () => {
    const rows: ReviewRow[] = [
      { line: 2, status: 'ready', errors: [], warnings: [], patient },
      {
        line: 3,
        status: 'error',
        errors: ['invalid_phone', 'invalid_email'],
        warnings: ['unknown_gender'],
        patient,
      },
      { line: 4, status: 'duplicate', errors: [], warnings: [], patient },
      { line: 5, status: 'warning', errors: [], warnings: ['unknown_origin'], patient },
    ]
    expect(rejectedReportCsv(rows)).toBe(
      'linha;situacao;motivos\n' +
        '3;error;invalid_phone, invalid_email, unknown_gender\n' +
        '4;duplicate;duplicate',
    )
  })

  it('sem rejeitadas, só o cabeçalho', () => {
    expect(rejectedReportCsv([])).toBe('linha;situacao;motivos')
  })
})

describe('limites do banco e relatório', () => {
  const base = { name: 'Ana', phone: '912345678' }

  it('texto maior que a coluna é erro da linha, não da importação inteira', () => {
    expect(one({ ...base, postal_code: '1'.repeat(13) }).errors).toEqual(['field_too_long'])
    expect(one({ ...base, state: 'x'.repeat(61), city: 'y'.repeat(81) }).errors).toEqual([
      'field_too_long',
    ])
    expect(one({ ...base, street: 'x'.repeat(120) }).errors).toEqual([])
  })

  it('nascimento antes de 1900 é data inválida', () => {
    expect(one({ ...base, birth_date: '31/12/1899' }).errors).toEqual(['invalid_date'])
    expect(one({ ...base, birth_date: '01/01/1900' }).errors).toEqual([])
  })

  it('aceita "Prefiro não indicar"', () => {
    expect(one({ ...base, gender: 'Prefiro não indicar' }).warnings).toEqual([])
  })

  it('relatório com textos da tela e sem fórmula', () => {
    const report = rejectedReportCsv(validateRows([{ line: 2, values: {} }], makeCtx()), {
      header: ['=linha', '+situação', '@motivos'],
      status: () => '-erro',
      reason: (code) => (code === 'missing_name' ? 'Sem nome' : 'Sem telefone'),
    })
    expect(report).toBe("'=linha;'+situação;'@motivos\n2;'-erro;Sem nome, Sem telefone")
  })
})

describe('documento mascarado', () => {
  it('mostra só um pedaço', () => {
    expect(maskTaxId('BR', '52998224725')).toBe('***.982.247-**')
    expect(maskTaxId('PT', '123456789')).toBe('******789')
    expect(maskTaxId('BR', '123')).toBe('***')
    expect(maskTaxId('PT', null)).toBeNull()
  })
})

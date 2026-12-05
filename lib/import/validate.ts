// Importação de pacientes: validação de cada linha da planilha e relatório das rejeitadas.
// Módulo puro (servidor e testes). Reaproveita as regras de telefone, documento e gênero do
// cadastro do paciente.
import { validateTaxId } from '@/lib/country'
import type { CountryCode } from '@/lib/country'
import type { ImportColumn } from '@/lib/import/columns'
import { normalizePhone } from '@/lib/patients/phone'
import { GENDERS } from '@/lib/patients/schema'

export type RawRow = { line: number; values: Partial<Record<ImportColumn, string>> }
export type ImportError =
  | 'missing_name'
  | 'name_too_long'
  | 'missing_phone'
  | 'invalid_phone'
  | 'invalid_tax_id'
  | 'invalid_date'
  | 'invalid_email'
  | 'complaint_too_long'
  | 'field_too_long'
export type ImportWarning = 'unknown_origin' | 'unknown_gender' | 'unknown_status'
export type ImportedPatient = {
  full_name: string
  phone_e164: string | null
  email: string | null
  tax_id: string | null
  birth_date: string | null // 'YYYY-MM-DD'
  gender: (typeof GENDERS)[number]
  occupation: string | null
  postal_code: string | null
  street: string | null
  street_number: string | null
  complement: string | null
  district: string | null
  city: string | null
  state: string | null
  origin_channel_id: string | null
  active: boolean
  chief_complaint: string | null
}
export type ReviewRow = {
  line: number
  status: 'ready' | 'warning' | 'error' | 'duplicate'
  errors: ImportError[] // TODOS os erros da linha, na ordem da tabela de regras
  warnings: ImportWarning[] // na ordem: origin, gender, status
  patient: ImportedPatient
}
export type ValidateContext = {
  country: CountryCode
  todayISO: string // 'YYYY-MM-DD'
  channels: { id: string; name: string }[]
  existingTaxIds: Set<string> // documentos já no banco, só dígitos/letras, sem pontuação
  existingNamePhones: Set<string> // `${nameKey(nome)}|${telefoneE164}` já no banco
}

const NAME_MAX = 120
const COMPLAINT_MAX = 500
const EMAIL_MAX = 254
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const COMBINING_MARKS = /\p{M}/gu
const BIRTH_MIN = '1900-01-01' // o banco recusa datas anteriores
// Os limites das colunas de public.patients: estourar um derrubaria a importação inteira.
const TEXT_LIMITS = {
  occupation: 80,
  postal_code: 12,
  street: 120,
  street_number: 20,
  complement: 80,
  district: 80,
  city: 80,
  state: 60,
} as const

const GENDER_ALIASES: Record<string, (typeof GENDERS)[number]> = {
  feminino: 'female',
  f: 'female',
  mulher: 'female',
  masculino: 'male',
  m: 'male',
  homem: 'male',
  'nao binario': 'non_binary',
  'nao-binario': 'non_binary',
  outro: 'other',
  'prefiro nao informar': 'undisclosed',
  'nao informado': 'undisclosed',
  'prefiro nao indicar': 'undisclosed',
  'nao indicado': 'undisclosed',
}
const INACTIVE_STATUS = new Set(['inativo', 'inativa'])
const ACTIVE_STATUS = new Set(['ativo', 'ativa'])

/** Chave de comparação de nomes: apara, minúsculas, sem acentos, espaços repetidos viram um. */
export function nameKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/\s+/g, ' ')
}

const cell = (value: string | undefined): string => (value ?? '').trim()

/** Célula de texto livre: aparada, ou null quando vazia. */
const textOrNull = (value: string | undefined): string | null => cell(value) || null

/** 'DD/MM/AAAA', 'D/M/AAAA' ou 'AAAA-MM-DD' válida e não futura -> 'AAAA-MM-DD'. */
function parseBirthDate(raw: string, todayISO: string): string | null {
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  let normalized: string
  if (dmy) {
    normalized = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  } else if (iso) {
    normalized = raw
  } else {
    return null
  }
  const date = new Date(`${normalized}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) return null
  return normalized <= todayISO && normalized >= BIRTH_MIN ? normalized : null
}

/** Valida cada linha e devolve o paciente pronto (ou os motivos de rejeição) na mesma ordem. */
export function validateRows(rows: RawRow[], ctx: ValidateContext): ReviewRow[] {
  const seenTaxIds = new Set<string>()
  const seenNamePhones = new Set<string>()

  return rows.map((row) => {
    const values = row.values
    const fullName = cell(values.name).replace(/\s+/g, ' ')
    const phoneRaw = cell(values.phone)
    const taxIdRaw = cell(values.tax_id).replace(/[\s.\-/]/g, '')
    const birthRaw = cell(values.birth_date)
    const emailRaw = cell(values.email).toLowerCase()
    const complaint = cell(values.chief_complaint)

    const errors: ImportError[] = []
    if (!fullName) errors.push('missing_name')
    else if (fullName.length > NAME_MAX) errors.push('name_too_long')

    let phoneE164: string | null = null
    if (!phoneRaw) {
      errors.push('missing_phone')
    } else {
      phoneE164 = normalizePhone(phoneRaw, ctx.country)
      if (!phoneE164) errors.push('invalid_phone')
    }

    let taxId: string | null = null
    if (taxIdRaw) {
      taxId = taxIdRaw
      const kind = ctx.country === 'PT' ? 'nif' : 'cpf'
      if (!validateTaxId(kind, taxId)) errors.push('invalid_tax_id')
    }

    const birthDate = birthRaw ? parseBirthDate(birthRaw, ctx.todayISO) : null
    if (birthRaw && !birthDate) errors.push('invalid_date')

    let email: string | null = null
    if (emailRaw) {
      if (emailRaw.length <= EMAIL_MAX && EMAIL_RE.test(emailRaw)) email = emailRaw
      else errors.push('invalid_email')
    }

    if (complaint.length > COMPLAINT_MAX) errors.push('complaint_too_long')
    const tooLong = Object.entries(TEXT_LIMITS).some(
      ([column, max]) => cell(values[column as ImportColumn]).length > max,
    )
    if (tooLong) errors.push('field_too_long')

    const warnings: ImportWarning[] = []

    const originRaw = cell(values.origin)
    let originChannelId: string | null = null
    if (originRaw) {
      const key = nameKey(originRaw)
      originChannelId = ctx.channels.find((channel) => nameKey(channel.name) === key)?.id ?? null
      if (!originChannelId) warnings.push('unknown_origin')
    }

    const genderRaw = cell(values.gender)
    const gender = GENDER_ALIASES[nameKey(genderRaw)] ?? 'undisclosed'
    if (genderRaw && !Object.hasOwn(GENDER_ALIASES, nameKey(genderRaw))) {
      warnings.push('unknown_gender')
    }

    const statusKey = nameKey(cell(values.status))
    let active = true
    if (INACTIVE_STATUS.has(statusKey)) active = false
    else if (statusKey && !ACTIVE_STATUS.has(statusKey)) warnings.push('unknown_status')

    const patient: ImportedPatient = {
      full_name: fullName,
      phone_e164: phoneE164,
      email,
      tax_id: taxId,
      birth_date: birthDate,
      gender,
      occupation: textOrNull(values.occupation),
      postal_code: textOrNull(values.postal_code),
      street: textOrNull(values.street),
      street_number: textOrNull(values.street_number),
      complement: textOrNull(values.complement),
      district: textOrNull(values.district),
      city: textOrNull(values.city),
      state: textOrNull(values.state),
      origin_channel_id: originChannelId,
      active,
      chief_complaint: complaint || null,
    }

    let duplicate = false
    if (errors.length === 0) {
      const pair = `${nameKey(fullName)}|${phoneE164 ?? ''}`
      duplicate =
        (taxId !== null && (ctx.existingTaxIds.has(taxId) || seenTaxIds.has(taxId))) ||
        ctx.existingNamePhones.has(pair) ||
        seenNamePhones.has(pair)
      if (taxId !== null) seenTaxIds.add(taxId)
      seenNamePhones.add(pair)
    }

    const status: ReviewRow['status'] =
      errors.length > 0
        ? 'error'
        : duplicate
          ? 'duplicate'
          : warnings.length > 0
            ? 'warning'
            : 'ready'

    return { line: row.line, status, errors, warnings, patient }
  })
}

/**
 * Documento como aparece na revisão: CPF `***.982.247-**`; nos outros, só os 3 últimos
 * caracteres. Curto demais: nada.
 */
export function maskTaxId(country: CountryCode, taxId: string | null): string | null {
  if (!taxId) return null
  if (country === 'BR' && taxId.length === 11) {
    return `***.${taxId.slice(3, 6)}.${taxId.slice(6, 9)}-**`
  }
  if (taxId.length <= 4) return '***'
  return '*'.repeat(taxId.length - 3) + taxId.slice(-3)
}

/** Campo do CSV: sem fórmula de planilha; entre aspas quando tem separador, aspas ou quebra. */
export function csvField(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export type ReportRow = Pick<ReviewRow, 'line' | 'status' | 'errors' | 'warnings'>
export type ReportLabels = {
  header: readonly string[]
  status: (status: ReviewRow['status']) => string
  reason: (code: ImportError | ImportWarning | 'duplicate') => string
}
const CODES: ReportLabels = {
  header: ['linha', 'situacao', 'motivos'],
  status: (status) => status,
  reason: (code) => code,
}

/** Relatório das linhas rejeitadas (`error` e `duplicate`), na ordem recebida. */
export function rejectedReportCsv(rows: ReportRow[], labels: ReportLabels = CODES): string {
  const lines = [labels.header.map(csvField).join(';')]
  for (const row of rows) {
    if (row.status !== 'error' && row.status !== 'duplicate') continue
    const reasons: (ImportError | ImportWarning | 'duplicate')[] =
      row.status === 'duplicate' && row.errors.length === 0
        ? ['duplicate', ...row.warnings]
        : [...row.errors, ...row.warnings]
    const fields = [
      String(row.line),
      labels.status(row.status),
      reasons.map(labels.reason).join(', '),
    ]
    lines.push(fields.map(csvField).join(';'))
  }
  return lines.join('\n')
}

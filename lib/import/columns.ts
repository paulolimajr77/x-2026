// Títulos da planilha de importação de pacientes (doc 12): catálogo das colunas, apelidos
// aceitos em pt-BR e pt-PT e mapa de cabeçalho -> coluna. Módulo puro (servidor e testes).

export const TEMPLATE_COLUMNS = [
  'name',
  'phone',
  'email',
  'tax_id',
  'birth_date',
  'gender',
  'occupation',
  'postal_code',
  'street',
  'street_number',
  'complement',
  'district',
  'city',
  'state',
  'origin',
  'status',
  'chief_complaint',
] as const
export type ImportColumn = (typeof TEMPLATE_COLUMNS)[number]
export const REQUIRED_COLUMNS: readonly ImportColumn[] = ['name', 'phone']

export const HEADER_ALIASES: Record<ImportColumn, readonly string[]> = {
  name: ['Nome', 'Nome completo'],
  phone: ['Telefone', 'Celular', 'Telemóvel', 'WhatsApp'],
  email: ['E-mail', 'Email'],
  tax_id: ['CPF', 'NIF', 'Documento'],
  birth_date: ['Data de nascimento', 'Nascimento'],
  gender: ['Gênero', 'Género', 'Sexo'],
  occupation: ['Profissão'],
  postal_code: ['CEP', 'Código postal'],
  street: ['Rua', 'Endereço', 'Morada'],
  street_number: ['Número', 'Nº'],
  complement: ['Complemento'],
  district: ['Bairro', 'Freguesia'],
  city: ['Cidade', 'Localidade'],
  state: ['Estado', 'UF', 'Distrito'],
  origin: ['Origem', 'Canal de origem'],
  status: ['Situação', 'Status'],
  chief_complaint: ['Queixa principal', 'Motivo da procura'],
}

const COMBINING_MARKS = /\p{M}/gu

/** Título como digitado -> chave de comparação: sem asterisco final, minúsculas, sem acentos. */
export function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .replace(/\s*\*$/, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/\s+/g, ' ')
}

const ALIAS_TO_COLUMN = new Map<string, ImportColumn>(
  TEMPLATE_COLUMNS.flatMap((column) =>
    HEADER_ALIASES[column].map((alias): [string, ImportColumn] => [normalizeHeader(alias), column]),
  ),
)

/**
 * Mapa dos títulos da planilha para as colunas do modelo. Vale a primeira ocorrência; as
 * seguintes ficam ignoradas (`null`) e entram em `duplicated`, na ordem em que repetem.
 * Título desconhecido também fica `null`.
 */
export function mapHeaders(headers: string[]): {
  columns: (ImportColumn | null)[]
  missing: ImportColumn[]
  duplicated: ImportColumn[]
} {
  const columns: (ImportColumn | null)[] = []
  const found = new Set<ImportColumn>()
  const duplicated: ImportColumn[] = []
  for (const header of headers) {
    const column = ALIAS_TO_COLUMN.get(normalizeHeader(header)) ?? null
    if (column === null) {
      columns.push(null)
    } else if (found.has(column)) {
      columns.push(null)
      if (!duplicated.includes(column)) duplicated.push(column)
    } else {
      found.add(column)
      columns.push(column)
    }
  }
  return { columns, missing: REQUIRED_COLUMNS.filter((column) => !found.has(column)), duplicated }
}

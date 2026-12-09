// Parâmetros da lista completa de pacientes (o que vem da URL) e os links que a tela monta.
// Módulo puro: serve à tela e aos testes.

export const PATIENT_FILTERS = [
  'active',
  'inactive',
  'with_appointments',
  'without_appointments',
  'need_return',
  'new_this_month',
  // Marcação agendada de hoje a 30 dias (o cartão "Com marcação").
  'upcoming',
  // Último pedido de dados sem resposta (1.38; exige patients.edit).
  'intake_pending',
] as const

export type PatientFilter = (typeof PATIENT_FILTERS)[number]

export type PatientListState = { q: string; filter: PatientFilter; page: number }

/** Tamanho da página da lista (o mesmo limite que o banco aplica). */
export const PATIENT_PAGE_SIZE = 50

/** Teto da página pedida na URL: evita deslocamento absurdo no banco. */
export const PATIENT_MAX_PAGE = 10000

const MAX_QUERY = 120

export function isPatientFilter(value: unknown): value is PatientFilter {
  return typeof value === 'string' && (PATIENT_FILTERS as readonly string[]).includes(value)
}

export function parseListParams(
  params: Record<string, string | string[] | undefined>,
): PatientListState {
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, MAX_QUERY) : ''
  const filter = isPatientFilter(params.filtro) ? params.filtro : 'active'

  let page = 1
  if (typeof params.pagina === 'string' && /^[0-9]+$/.test(params.pagina)) {
    const parsed = Number(params.pagina)
    if (Number.isSafeInteger(parsed) && parsed >= 1) {
      page = Math.min(parsed, PATIENT_MAX_PAGE)
    }
  }

  return { q, filter, page }
}

/** `/pacientes` com só o que difere do padrão, na ordem q, filtro, pagina. */
export function listHref(state: PatientListState): string {
  const q = state.q.trim()
  const parts: string[] = []
  if (q !== '') parts.push(`q=${encodeURIComponent(q)}`)
  if (state.filter !== 'active') parts.push(`filtro=${encodeURIComponent(state.filter)}`)
  if (state.page > 1) parts.push(`pagina=${state.page}`)
  return parts.length === 0 ? '/pacientes' : `/pacientes?${parts.join('&')}`
}

/** Percentual de sessões restantes (0..100, arredondado); null quando não há como calcular. */
export function sessionsPercent(remaining: number | null, total: number | null): number | null {
  if (remaining === null || total === null || total <= 0) return null
  const percent = Math.round((remaining / total) * 100)
  return Math.min(100, Math.max(0, percent))
}

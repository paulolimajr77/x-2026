// Ficha do paciente: parâmetros da URL (aba, ordem, página) e idade em anos pelo dia civil da clínica.
// Módulo puro: serve à tela e aos testes.

export const PATIENT_RECORD_TABS = ['appointments', 'finance', 'sales'] as const
export type PatientRecordTab = (typeof PATIENT_RECORD_TABS)[number]

export const PATIENT_RECORD_ORDERS = ['asc', 'desc'] as const
export type PatientRecordOrder = (typeof PATIENT_RECORD_ORDERS)[number]

export type PatientRecordState = {
  tab: PatientRecordTab
  order: PatientRecordOrder
  page: number
}

export const PATIENT_RECORD_PAGE_SIZE = 50
export const PATIENT_RECORD_MAX_PAGE = 10000

export function isPatientRecordTab(value: unknown): value is PatientRecordTab {
  return typeof value === 'string' && (PATIENT_RECORD_TABS as readonly string[]).includes(value)
}

export function isPatientRecordOrder(value: unknown): value is PatientRecordOrder {
  return value === 'asc' || value === 'desc'
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function leapDayIncluded(birthMonth: string, birthDay: string, year: number): [string, string] {
  // Aniversário em 29/02: em anos não bissextos, conta como 28/02.
  if (birthMonth === '02' && birthDay === '29' && !isLeapYear(year)) {
    return ['02', '28']
  }
  return [birthMonth, birthDay]
}

export function ageInYears(birthDate: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null
  const by = Number(birthDate.slice(0, 4))
  const bm = birthDate.slice(5, 7)
  const bd = birthDate.slice(8, 10)
  const ty = Number(today.slice(0, 4))
  const tm = today.slice(5, 7)
  const td = today.slice(8, 10)
  let years = ty - by
  const [bmC, bdC] = leapDayIncluded(bm, bd, ty)
  if (tm + td < bmC + bdC) years -= 1
  if (years < 0) return null
  return years
}

export function parseRecordParams(
  params: Record<string, string | string[] | undefined>,
  allowedTabs: readonly PatientRecordTab[] = PATIENT_RECORD_TABS,
): PatientRecordState {
  const allowed = allowedTabs.length > 0 ? allowedTabs : PATIENT_RECORD_TABS
  let tab: PatientRecordTab = allowed[0]
  if (
    typeof params.aba === 'string' &&
    isPatientRecordTab(params.aba) &&
    allowed.includes(params.aba)
  ) {
    tab = params.aba
  }

  const order = isPatientRecordOrder(params.ordem) ? params.ordem : 'desc'

  let page = 1
  if (typeof params.pagina === 'string' && /^[0-9]+$/.test(params.pagina)) {
    const parsed = Number(params.pagina)
    if (Number.isSafeInteger(parsed) && parsed >= 1) {
      page = Math.min(parsed, PATIENT_RECORD_MAX_PAGE)
    }
  }

  return { tab, order, page }
}

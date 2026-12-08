'use server'
// Abre um lançamento de receita no painel do Financeiro fora da tela de lançamentos (tarefa 1.29:
// a aba Financeiro da ficha e a aba Pagamentos do painel da venda). Só lê: editar e receber
// continuam nas ações de lib/finance/actions.ts, que conferem tudo de novo. Sem finance.edit o
// painel abre só para leitura.
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { authorIds, ENTRY_COLUMNS, toFinanceEntry, type EntryRow } from './entry-row'
import { loadCategoryOptions, loadMethodOptions } from './options'
import { readMemberNames, readPatientNames } from './read'
import { todayIn } from './status'
import type { CategoryOption, MethodOption } from '@/components/finance/shared'
import type { FinanceEntry } from './view'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type EntryPanelData = {
  entry: FinanceEntry
  categories: CategoryOption[]
  methods: MethodOption[]
  today: string
  money: { currency: string; locale: string }
  /** Editar e receber (finance.edit); sem ela o painel só mostra. */
  canEdit: boolean
}

export type EntryPanelResult = { ok: true; data: EntryPanelData } | { ok: false; error: string }

export async function getEntryPanelData(
  renderedOrgId: string,
  entryId: string,
): Promise<EntryPanelResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false, error: refusal }
  // Quem vê o financeiro da clínica ou o financeiro do paciente (a RLS decide a linha).
  const seesFinance = (await checkPermission('finance.view')).allowed
  if (!seesFinance && !(await checkPermission('patients.finance_view')).allowed) {
    return { ok: false, error: 'forbidden' }
  }
  if (!UUID_RE.test(entryId)) return { ok: false, error: 'notFound' }
  const db = await createSupabaseServerClient()
  if (!db) return { ok: false, error: 'forbidden' }

  try {
    const read = await db
      .from('finance_entries')
      .select(ENTRY_COLUMNS)
      .eq('id', entryId)
      .eq('organization_id', org.id)
      .eq('kind', 'income')
      .maybeSingle()
    if (read.error) throw new Error(read.error.message)
    const row = read.data as unknown as EntryRow | null
    if (!row) return { ok: false, error: 'notFound' }

    const canEdit = (await checkPermission('finance.edit')).allowed
    const [names, members, categories, methods] = await Promise.all([
      // O nome pelo leitor do Financeiro só com finance.view; com o financeiro do paciente, a
      // tela que abriu o painel já mostra quem é.
      row.patient_id && seesFinance
        ? readPatientNames(db, org.id, [row.patient_id])
        : new Map<string, string>(),
      readMemberNames(db, org.id, authorIds(row)),
      loadCategoryOptions(db, org.id),
      loadMethodOptions(db, org),
    ])
    return {
      ok: true,
      data: {
        entry: toFinanceEntry(row, {
          patientName: row.patient_id ? (names.get(row.patient_id) ?? null) : null,
          members,
          org,
        }),
        categories,
        methods,
        today: todayIn(org.timezone),
        money: { currency: org.currency, locale: org.locale },
        canEdit,
      },
    }
  } catch (error) {
    logError(error, { route: 'getEntryPanelData', orgId: org.id })
    return { ok: false, error: 'generic' }
  }
}

export type NewEntryOptions = {
  categories: CategoryOption[]
  methods: MethodOption[]
  today: string
  money: { currency: string; locale: string }
}

/** Opções do "Novo lançamento" do painel da venda (exige finance.create; o banco confere a venda). */
export async function getNewEntryOptions(
  renderedOrgId: string,
): Promise<{ ok: true; data: NewEntryOptions } | { ok: false; error: string }> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false, error: refusal }
  if (!(await checkPermission('finance.create')).allowed) return { ok: false, error: 'forbidden' }
  const db = await createSupabaseServerClient()
  if (!db) return { ok: false, error: 'forbidden' }
  try {
    const [categories, methods] = await Promise.all([
      loadCategoryOptions(db, org.id),
      loadMethodOptions(db, org),
    ])
    return {
      ok: true,
      data: {
        categories,
        methods,
        today: todayIn(org.timezone),
        money: { currency: org.currency, locale: org.locale },
      },
    }
  } catch (error) {
    logError(error, { route: 'getNewEntryOptions', orgId: org.id })
    return { ok: false, error: 'generic' }
  }
}

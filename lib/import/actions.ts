'use server'
// Ações de servidor da importação de pacientes. As duas recebem o ARQUIVO: o servidor relê,
// revalida e confere os duplicados a cada envio (nunca confia na revisão feita no navegador).
// A clínica é a ativa (getOrgForWrite); quem pode importar está em ./access, e o banco confere
// de novo.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey, PermissionScope } from '@/lib/permissions/catalog'
import { formatPhone } from '@/lib/patients/phone'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'
import { importAllowed } from './access'
import { MAX_FILE_BYTES } from './limits'
import { ImportFileError, parseSheet } from './parse'
import { importable, type ImportErrorKey, type ReviewState, type RunState } from './review'
import { maskTaxId, nameKey, validateRows, type ReviewRow, type ValidateContext } from './validate'

type Org = NonNullable<Awaited<ReturnType<typeof getOrgForWrite>>['org']>
type DbError = { message: string; code?: string }
type Match = { i: number; tax: boolean; pair: boolean }

const fail = (error: ImportErrorKey) => ({ ok: false as const, error })

function dbError(error: DbError, orgId: string): ImportErrorKey {
  if (error.code === '42501') return 'forbidden'
  if (error.message.includes('too_many_rows')) return 'too_many_rows'
  logError(new Error(`import: ${error.code ?? ''} ${error.message}`), { route: 'import', orgId })
  return 'generic'
}

async function open({ org, refusal }: OrgForWrite) {
  if (!org) return fail(refusal)
  const keys = ['system.import', 'patients.create', 'patients.view'] as const
  const scopes = new Map<PermissionKey, PermissionScope | null>()
  for (const key of keys) scopes.set(key, (await checkPermission(key)).scope)
  if (!importAllowed((key) => scopes.get(key))) return fail('forbidden')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  return { ok: true as const, org, client }
}

/** Canais ativos da clínica; os padrões valem pelo nome em qualquer dos dois idiomas. */
async function loadChannels(
  client: AppSupabaseClient,
  org: Org,
): Promise<ValidateContext['channels']> {
  const { data, error } = await client
    .from('lead_channels')
    .select('id, default_key, name')
    .eq('organization_id', org.id)
    .is('archived_at', null)
  if (error) throw error
  type Channel = {
    id: string
    default_key: keyof typeof ptBR.patients.channels.keys | null
    name: string | null
  }
  return (data as Channel[]).flatMap(({ id, default_key, name }) =>
    default_key
      ? [ptBR, ptPT].map((m) => ({ id, name: m.patients.channels.keys[default_key] }))
      : [{ id, name: name ?? '' }],
  )
}

type Analysis = { ok: true; fileName: string; rows: ReviewRow[] }

// O campo "file" do formulário: o arquivo enviado (o tamanho é conferido em analyse).
const fileField = z.instanceof(File)

/** Lê e classifica o arquivo enviado, já com o que existe na clínica. */
async function analyse(
  client: AppSupabaseClient,
  org: Org,
  sent: z.ZodSafeParseResult<File>,
): Promise<Analysis | { ok: false; error: ImportErrorKey }> {
  if (!sent.success) return fail('invalid_file')
  const file = sent.data
  // Antes de ler o conteúdo para a memória.
  if (file.size > MAX_FILE_BYTES) return fail('file_too_large')
  try {
    const raw = await parseSheet(new Uint8Array(await file.arrayBuffer()), file.name)
    const ctx: ValidateContext = {
      country: org.country,
      todayISO: todayIn(org.timezone),
      channels: await loadChannels(client, org),
      existingTaxIds: new Set(),
      existingNamePhones: new Set(),
    }
    const candidates = validateRows(raw, ctx)
      .filter((row) => row.status !== 'error')
      .map(({ patient }) => ({
        full_name: patient.full_name,
        phone_e164: patient.phone_e164,
        tax_id: patient.tax_id,
      }))
    if (candidates.length > 0) {
      const { data, error } = await client.rpc('import_existing_patients', {
        p_org: org.id,
        p_rows: candidates,
      })
      if (error) return fail(dbError(error, org.id))
      for (const match of data as Match[]) {
        const found = candidates[match.i]
        if (match.tax && found.tax_id) ctx.existingTaxIds.add(found.tax_id)
        if (match.pair) {
          ctx.existingNamePhones.add(`${nameKey(found.full_name)}|${found.phone_e164}`)
        }
      }
    }
    const fileName = file.name.replace(/\p{Cc}/gu, '').trim()
    return { ok: true, fileName: [...fileName].slice(-200).join(''), rows: validateRows(raw, ctx) }
  } catch (error) {
    if (error instanceof ImportFileError) return fail(error.code)
    return fail(dbError(error as DbError, org.id))
  }
}

export async function reviewImport(renderedOrgId: string, form: FormData): Promise<ReviewState> {
  const opened = await open(await getOrgForWrite(renderedOrgId))
  if (!opened.ok) return opened
  const analysed = await analyse(opened.client, opened.org, fileField.safeParse(form.get('file')))
  if (!analysed.ok) return analysed
  return {
    ok: true,
    error: null,
    review: {
      fileName: analysed.fileName,
      items: analysed.rows.map(({ line, status, errors, warnings, patient }) => ({
        line,
        status,
        errors,
        warnings,
        name: patient.full_name,
        phone: patient.phone_e164 ? formatPhone(patient.phone_e164) : null,
        taxId: maskTaxId(opened.org.country, patient.tax_id),
        taxSearch: patient.tax_id ?? '',
        active: patient.active,
      })),
    },
  }
}

export async function runImport(renderedOrgId: string, form: FormData): Promise<RunState> {
  const opened = await open(await getOrgForWrite(renderedOrgId))
  if (!opened.ok) return opened
  const { client, org } = opened
  const analysed = await analyse(client, org, fileField.safeParse(form.get('file')))
  if (!analysed.ok) return analysed

  const { rows, fileName } = analysed
  const patients = rows.filter((row) => importable(row.status)).map((row) => row.patient)
  if (patients.length === 0) return fail('nothing_to_import')
  const count = (status: ReviewRow['status']) => rows.filter((r) => r.status === status).length
  const { data: jobId, error } = await client.rpc('import_patients', {
    p_org: org.id,
    p_job: {
      file_name: fileName,
      rows_total: rows.length,
      rows_skipped: count('duplicate'),
      rows_error: count('error'),
    },
    p_rows: patients,
  })
  if (error) return fail(dbError(error, org.id))
  revalidatePath('/pacientes')

  const job = await client
    .from('import_jobs')
    .select('rows_imported, rows_skipped, rows_error')
    .eq('organization_id', org.id)
    .eq('id', jobId as string)
    .single()
  // A gravação já foi confirmada: sem o resumo do banco, vale a contagem feita aqui (mostrar
  // erro levaria a pessoa a importar de novo).
  if (job.error) dbError(job.error, org.id)
  return {
    ok: true,
    error: null,
    result: {
      imported: job.data?.rows_imported ?? patients.length,
      skipped: job.data?.rows_skipped ?? count('duplicate'),
      errors: job.data?.rows_error ?? count('error'),
    },
  }
}

'use server'
// Bloqueios de agenda (doc 12 §46). Confere a clínica ativa e agenda.blocks_*, valida e grava
// pelas funções do banco (tudo ou nada). O alcance "só os meus" é da RLS. Erro do banco vira chave
// de agenda.blocks.errors.*.
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { readBlockForm, type BlockState } from './block-schema'
import { expandBlockRepetition } from './blocks'
import { localParts } from './range'
import { toUtc } from './time'
import { clockTime } from './view'

const COLUMNS = 'id, series_id, starts_at, ends_at, updated_at'

type DbError = { message: string; code?: string }
type Row = {
  id: string
  series_id: string | null
  starts_at: string
  ends_at: string
  updated_at: string
}
type Permission = 'agenda.blocks_create' | 'agenda.blocks_edit' | 'agenda.blocks_delete'

function dbKey(error: DbError, orgId: string): string {
  if (error.message.includes('invalid_professional')) return 'invalidProfessional'
  if (error.message.includes('block_changed')) return 'blockChanged'
  if (error.message.includes('series_partial')) return 'seriesPartial'
  if (error.code === '42501') return 'forbidden'
  logError(new Error(`bloqueios: ${error.code ?? ''} ${error.message}`), { route: 'agenda', orgId })
  return 'generic'
}

/** Clínica ativa (o id da tela só é comparado), permissão e o cliente que grava. */
async function writing({ org, refusal }: OrgForWrite, permission: Permission) {
  if (!org) return { refusal: refusal as string }
  if (!(await checkPermission(permission)).allowed) return { refusal: 'forbidden' }
  const client = await createAuditedServerClient()
  if (!client) return { refusal: 'forbidden' }
  return { refusal: null, org, client }
}

const refuse = (error: string | null, fieldErrors: BlockState['fieldErrors'] = {}): BlockState => ({
  ok: false,
  error,
  fieldErrors,
})
const invalid = (field: string, key: string) => refuse('review', { [field]: key })

function saved(count?: number): BlockState {
  revalidatePath('/agenda')
  return { ok: true, error: null, fieldErrors: {}, ...(count === undefined ? {} : { count }) }
}

export async function createBlocks(
  renderedOrgId: string,
  _previous: BlockState,
  formData: FormData,
): Promise<BlockState> {
  const ctx = await writing(await getOrgForWrite(renderedOrgId), 'agenda.blocks_create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  // Os campos o readBlockForm valida (zod); aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(formData).success) return refuse('review')
  const form = readBlockForm(formData)
  if (!form.ok) return refuse('review', form.fieldErrors)
  const input = form.value

  let occurrences: { startsAt: Date; endsAt: Date }[]
  let seriesId: string | null = null
  if (input.mode === 'repeat') {
    try {
      occurrences = expandBlockRepetition(input.repetition, org.timezone)
    } catch (error) {
      return invalid(
        'until_date',
        (error as Error).message === 'too_many_occurrences' ? 'tooMany' : 'invalidDate',
      )
    }
    if (occurrences.length === 0) return invalid('until_date', 'noOccurrences')
    seriesId = randomUUID()
  } else {
    try {
      occurrences = [
        {
          startsAt: toUtc(input.startDate, input.startTime, org.timezone),
          endsAt: toUtc(input.endDate, input.endTime, org.timezone),
        },
      ]
    } catch {
      return invalid('start_time', 'invalidLocalTime')
    }
    if (occurrences[0].endsAt <= occurrences[0].startsAt) {
      return invalid('end_time', 'endBeforeStart')
    }
  }

  const { error } = await client.rpc('create_agenda_blocks', {
    p_org: org.id,
    p_blocks: occurrences.map((o) => ({
      professional_user_id: input.professionalId,
      starts_at: o.startsAt.toISOString(),
      ends_at: o.endsAt.toISOString(),
      reason: input.reason,
      series_id: seriesId,
    })),
  })
  return error ? refuse(dbKey(error, org.id)) : saved()
}

/** Edita "só este" ou "toda a série". Na série mudam horário, profissional e motivo. */
export async function updateBlock(
  renderedOrgId: string,
  blockId: string,
  _previous: BlockState,
  formData: FormData,
): Promise<BlockState> {
  const ctx = await writing(await getOrgForWrite(renderedOrgId), 'agenda.blocks_edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(blockId).success) return refuse('blockChanged')
  const form = readBlockForm(formData)
  if (!form.ok) return refuse('review', form.fieldErrors)
  const input = form.value
  if (input.mode !== 'period') return refuse('review')

  const found = await client
    .from('agenda_blocks')
    .select(COLUMNS)
    .eq('organization_id', org.id)
    .eq('id', blockId)
    .maybeSingle()
  if (found.error) return refuse(dbKey(found.error, org.id))
  const current = found.data as Row | null
  if (!current) return refuse('blockChanged')
  // Outra pessoa mexeu depois que a tela leu (ou a tela não disse o que viu): nada se grava.
  if (formData.get('seen_updated_at') !== current.updated_at) return refuse('blockChanged')

  const localDay = (iso: string) => localParts(new Date(iso), org.timezone).day
  // Dia e hora iguais: fica o mesmo instante (vale para a hora repetida do horário de verão).
  const instant = (date: string, time: string, was: string) => {
    const local = localParts(new Date(was), org.timezone)
    return local.day === date && clockTime(local.minutes) === time
      ? new Date(was)
      : toUtc(date, time, org.timezone)
  }

  let rows = [current]
  const series = formData.get('scope') === 'series' && current.series_id !== null
  if (series) {
    if (input.startDate !== localDay(current.starts_at)) return invalid('start_date', 'seriesDate')
    if (input.endDate !== localDay(current.ends_at)) return invalid('end_date', 'seriesDate')
    const all = await client
      .from('agenda_blocks')
      .select(COLUMNS)
      .eq('organization_id', org.id)
      .eq('series_id', current.series_id!)
      .order('starts_at')
      .limit(1000)
    if (all.error) return refuse(dbKey(all.error, org.id))
    rows = all.data as Row[]
    // A versão da série é a gravação mais nova dela: mudança em outra data também recusa.
    const newest = await client
      .from('agenda_blocks')
      .select('updated_at')
      .eq('organization_id', org.id)
      .eq('series_id', current.series_id!)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (newest.error) return refuse(dbKey(newest.error, org.id))
    const version = (newest.data as { updated_at: string } | null)?.updated_at
    if (formData.get('seen_series_updated_at') !== version) return refuse('blockChanged')
  }

  const blocks = []
  for (const row of rows) {
    let startsAt: Date
    let endsAt: Date
    try {
      startsAt = instant(
        series ? localDay(row.starts_at) : input.startDate,
        input.startTime,
        row.starts_at,
      )
      endsAt = instant(series ? localDay(row.ends_at) : input.endDate, input.endTime, row.ends_at)
    } catch {
      return invalid('start_time', 'invalidLocalTime')
    }
    if (endsAt <= startsAt) return invalid('end_time', 'endBeforeStart')
    blocks.push({
      id: row.id,
      professional_user_id: input.professionalId,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      reason: input.reason,
      updated_at: row.updated_at,
    })
  }

  const { data, error } = await client.rpc('update_agenda_blocks', {
    p_org: org.id,
    p_blocks: blocks,
    p_series: series ? (current.series_id ?? undefined) : undefined,
  })
  return error ? refuse(dbKey(error, org.id)) : saved(data as number)
}

export async function deleteBlock(
  renderedOrgId: string,
  blockId: string,
  scope: 'one' | 'series',
): Promise<{ ok: boolean; error: string | null; count?: number }> {
  const no = (error: string) => ({ ok: false, error })
  const ctx = await writing(await getOrgForWrite(renderedOrgId), 'agenda.blocks_delete')
  if (ctx.refusal !== null) return no(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(blockId).success) return no('blockChanged')

  const found = await client
    .from('agenda_blocks')
    .select(COLUMNS)
    .eq('organization_id', org.id)
    .eq('id', blockId)
    .maybeSingle()
  if (found.error) return no(dbKey(found.error, org.id))
  const current = found.data as Row | null
  if (!current) return no('blockChanged')

  let count: number
  if (scope === 'series' && current.series_id) {
    // A série sai inteira ou não sai (a função do banco confere).
    const { data, error } = await client.rpc('delete_agenda_series', {
      p_org: org.id,
      p_series: current.series_id,
    })
    if (error) return no(dbKey(error, org.id))
    count = data as number
  } else {
    const { data, error } = await client
      .from('agenda_blocks')
      .delete()
      .eq('organization_id', org.id)
      .eq('id', blockId)
      .select('id')
    if (error) return no(dbKey(error, org.id))
    if (!data?.length) return no('blockChanged')
    count = data.length
  }
  revalidatePath('/agenda')
  return { ok: true, error: null, count }
}

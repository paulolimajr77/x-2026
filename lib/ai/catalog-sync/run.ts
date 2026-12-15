// A rodada da sincronização: busca, plano e gravação (ai_catalog_apply, service_role). Porte de
// app/api/v1/cron/sync-model-catalog/route.ts do DeskcommCRM. O worker usa: nada de next/* aqui.
// Nunca vai para o log o corpo da resposta nem o erro do banco, só o código.
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { translateModelsDev } from './models-dev'
import { translateOpenRouter, type CatalogRow, type OpenRouterModel } from './openrouter'
import { planSync, SuspiciousCatalogError, type ExistingModel } from './plan'

type Source = 'openrouter' | 'models.dev'
type Fetcher = () => Promise<unknown>

export type SyncResult = {
  source: Source
  received: number
  written: number
  deprecated: number
  revived: number
}

const STALE_MS = 24 * 3_600_000

async function fetchJson(url: string, errorPrefix: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`${errorPrefix}_status_${res.status}`)
  return res.json()
}

const fetchOpenRouter: Fetcher = () =>
  fetchJson('https://openrouter.ai/api/v1/models', 'catalogo_origem')
const fetchModelsDev: Fetcher = () => fetchJson('https://models.dev/api.json', 'catalogo_nativo')

async function apply(db: AppSupabaseClient, source: Source, rows: CatalogRow[], gone: string[]) {
  const { data, error } = await db.rpc('ai_catalog_apply', {
    p_source: source,
    p_rows: rows,
    p_deprecate: gone,
  })
  if (error || !data) throw new Error('catalogo_gravacao_falhou')
  // A função devolve jsonb: o gerador só sabe que é Json.
  return data as { written: number; deprecated: number }
}

export async function syncOpenRouter(
  db: AppSupabaseClient,
  fetcher: Fetcher = fetchOpenRouter,
): Promise<SyncResult> {
  const body = (await fetcher()) as { data?: OpenRouterModel[] } | null
  if (!Array.isArray(body?.data)) throw new Error('catalogo_origem_shape_inesperado')
  const rows = translateOpenRouter(body.data)

  const { data, error } = await db.rpc('ai_catalog_existing', { p_source: 'openrouter' })
  if (error) throw new Error('catalogo_leitura_falhou')
  const plan = planSync(rows, data as ExistingModel[])

  const done = await apply(db, 'openrouter', plan.upsert, plan.deprecate)
  return { source: 'openrouter', received: rows.length, ...done, revived: plan.revive.length }
}

/** Só grava (e atualiza): sumir do agregador não aposenta modelo do fabricante. */
export async function syncModelsDev(
  db: AppSupabaseClient,
  fetcher: Fetcher = fetchModelsDev,
): Promise<SyncResult> {
  const rows = translateModelsDev(await fetcher())
  // Resposta no formato certo, mas sem modelo de conversa utilizável, não é sucesso.
  if (
    !['openai', 'anthropic', 'google'].every((p) =>
      rows.some((r) => r.provider === p && r.supports_tools),
    )
  ) {
    throw new Error('catalogo_nativo_vazio')
  }
  const done = await apply(db, 'models.dev', rows, [])
  return { source: 'models.dev', received: rows.length, ...done, revived: 0 }
}

type LogEntry = {
  event: 'catalog_synced' | 'catalog_sync_failed'
  source?: Source
  code?: string
  written?: number
  deprecated?: number
}

const codeOf = (error: unknown): string => {
  if (error instanceof SuspiciousCatalogError) return 'catalog_suspicious'
  const name = error instanceof Error ? error.name : ''
  if (name === 'TimeoutError') return 'catalogo_tempo_esgotado'
  if (name === 'ZodError') return 'catalogo_formato_inesperado'
  const message = error instanceof Error ? error.message : ''
  return /^catalogo_[a-z0-9_]{1,60}$/.test(message) ? message : 'unknown'
}

/** Sincroniza a fonte nunca sincronizada ou parada há mais de 24 h. Não lança. */
export async function syncStaleSources(
  db: AppSupabaseClient,
  {
    now = new Date(),
    fetchers = { openrouter: fetchOpenRouter, modelsDev: fetchModelsDev },
    log = () => {},
  }: {
    now?: Date
    fetchers?: { openrouter: Fetcher; modelsDev: Fetcher }
    log?: (entry: LogEntry) => void
  } = {},
): Promise<void> {
  const { data, error } = await db.rpc('ai_catalog_status')
  if (error || !Array.isArray(data)) {
    return log({ event: 'catalog_sync_failed', code: 'catalogo_estado_falhou' })
  }
  const fresh = new Set(
    data.filter((s) => now.getTime() - Date.parse(s.synced_at) < STALE_MS).map((s) => s.source),
  )
  const rounds: [Source, () => Promise<SyncResult>][] = [
    ['openrouter', () => syncOpenRouter(db, fetchers.openrouter)],
    ['models.dev', () => syncModelsDev(db, fetchers.modelsDev)],
  ]
  await Promise.all(
    rounds
      .filter(([source]) => !fresh.has(source))
      .map(async ([source, run]) => {
        try {
          const { written, deprecated } = await run()
          log({ event: 'catalog_synced', source, written, deprecated })
        } catch (e) {
          log({ event: 'catalog_sync_failed', source, code: codeOf(e) })
        }
      }),
  )
}

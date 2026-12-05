// Ações da importação: o servidor relê o arquivo a cada envio, a clínica é a ativa, só as
// linhas prontas ou com aviso vão ao banco e a resposta ao navegador mascara o documento.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reviewImport, runImport } from '@/lib/import/actions'
import { MAX_FILE_BYTES } from '@/lib/import/limits'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const state = vi.hoisted(() => ({
  allowed: new Set<string>(),
  existing: [] as { i: number; tax: boolean; pair: boolean }[],
  viewScope: 'team',
  rpcError: null as null | { message: string; code?: string },
  jobError: null as null | { message: string },
  calls: [] as { name: string; args: Record<string, unknown> }[],
}))

vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    name: 'B',
    country: 'PT',
    currency: 'EUR',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({
  checkPermission: async (key: string) =>
    state.allowed.has(key)
      ? { allowed: true, scope: key === 'patients.view' ? state.viewScope : 'team' }
      : { allowed: false, scope: null },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))

/** Consulta encadeada que sempre resolve com o mesmo resultado. */
function query(data: unknown, error: unknown = null) {
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is', 'single']) chain[method] = () => chain
  chain.then = (done: (value: unknown) => unknown) => done({ data: error ? null : data, error })
  return chain
}
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    from: (table: string) =>
      query(
        table === 'lead_channels'
          ? [{ id: 'ch-ref', default_key: 'referral', name: null }]
          : { rows_imported: 1, rows_skipped: 1, rows_error: 1 },
        table === 'import_jobs' ? state.jobError : null,
      ),
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.calls.push({ name, args })
      if (state.rpcError) return { data: null, error: state.rpcError }
      return { data: name === 'import_patients' ? 'job-1' : state.existing, error: null }
    },
  }),
}))

const CSV = [
  'Nome;Telemóvel;NIF;Origem',
  'Nova;912345678;123456789;Indicação',
  'Má;12;;',
  'Maria;912000001;;',
].join('\n')

function upload(content: string | Uint8Array<ArrayBuffer> = CSV, name = 'pacientes.csv') {
  const form = new FormData()
  form.set('file', new File([content], name))
  return form
}

beforeEach(() => {
  state.allowed = new Set(['system.import', 'patients.create', 'patients.view'])
  state.viewScope = 'team'
  state.existing = [{ i: 1, tax: false, pair: true }]
  state.rpcError = null
  state.jobError = null
  state.calls = []
})

describe('reviewImport', () => {
  it('classifica as linhas, confere duplicados no banco e mascara o documento', async () => {
    const result = await reviewImport(ORG, upload())
    expect(result.error).toBeNull()
    expect(result.review?.items.map((item) => item.status)).toEqual(['ready', 'error', 'duplicate'])
    expect(result.review?.items[0]).toMatchObject({ line: 2, name: 'Nova', taxId: '******789' })
    expect(result.review?.items[0].warnings).toEqual([])
    expect(state.calls).toEqual([
      {
        name: 'import_existing_patients',
        args: {
          p_org: ORG,
          p_rows: [
            { full_name: 'Nova', phone_e164: '+351912345678', tax_id: '123456789' },
            { full_name: 'Maria', phone_e164: '+351912000001', tax_id: null },
          ],
        },
      },
    ])
  })

  it('com pacientes "só os meus" nada é lido nem consultado', async () => {
    state.viewScope = 'own'
    expect((await reviewImport(ORG, upload())).error).toBe('forbidden')
    expect((await runImport(ORG, upload())).error).toBe('forbidden')
    expect(state.calls).toEqual([])
  })

  it.each(['system.import', 'patients.create', 'patients.view'])(
    'sem %s nada é lido',
    async (key) => {
      state.allowed.delete(key)
      expect((await reviewImport(ORG, upload())).error).toBe('forbidden')
      expect((await runImport(ORG, upload())).error).toBe('forbidden')
      expect(state.calls).toEqual([])
    },
  )

  it('recusa sem arquivo, grande demais ou ilegível', async () => {
    expect((await reviewImport(ORG, new FormData())).error).toBe('invalid_file')
    const big = upload(new Uint8Array(MAX_FILE_BYTES + 1))
    expect((await reviewImport(ORG, big)).error).toBe('file_too_large')
    expect((await reviewImport(ORG, upload('x', 'a.pdf'))).error).toBe('invalid_file')
    expect(state.calls).toEqual([])
  })
})

describe('runImport', () => {
  it('relê o arquivo e manda só o que pode entrar', async () => {
    const result = await runImport(ORG, upload())
    expect(result).toEqual({
      ok: true,
      error: null,
      result: { imported: 1, skipped: 1, errors: 1 },
    })
    const sent = state.calls.find((call) => call.name === 'import_patients')!.args
    expect(sent.p_org).toBe(ORG)
    expect(sent.p_job).toEqual({
      file_name: 'pacientes.csv',
      rows_total: 3,
      rows_skipped: 1,
      rows_error: 1,
    })
    expect(sent.p_rows).toMatchObject([{ full_name: 'Nova', origin_channel_id: 'ch-ref' }])
    expect(sent.p_rows).toHaveLength(1)
  })

  it('sem nada para importar não grava', async () => {
    expect((await runImport(ORG, upload('Nome;Telemóvel\nMá;1'))).error).toBe('nothing_to_import')
    expect(state.calls.some((call) => call.name === 'import_patients')).toBe(false)
  })

  it('gravou e a leitura do resumo falhou: não mostra erro', async () => {
    state.jobError = { message: 'boom' }
    expect(await runImport(ORG, upload())).toEqual({
      ok: true,
      error: null,
      result: { imported: 1, skipped: 1, errors: 1 },
    })
  })

  it('erro do banco vira chave de texto', async () => {
    state.rpcError = { message: 'forbidden', code: '42501' }
    expect((await runImport(ORG, upload())).error).toBe('forbidden')
    state.rpcError = { message: 'boom' }
    expect((await runImport(ORG, upload())).error).toBe('generic')
  })
})

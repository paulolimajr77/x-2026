import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEITORES, PUBLICADAS, QUEM_LE, semEfeito } from '@/lib/ai/agents/leitores'

// Colunas da versão, lidas dos tipos gerados do banco (bloco Row de ai_agent_versions).
const versionColumns = (): string[] => {
  const types = readFileSync(join(process.cwd(), 'lib/supabase/database.types.ts'), 'utf8')
  const start = types.indexOf('      ai_agent_versions: {')
  const row = types.slice(types.indexOf('Row: {', start))
  const body = row.slice(row.indexOf('{') + 1, row.indexOf('\n        }\n'))
  return [...body.matchAll(/^\s{10}([a-z_0-9]+)\??:/gm)].map((match) => match[1] as string)
}

describe('mapa campo → quem lê (lição do Deskcomm: controle que ninguém lê mente)', () => {
  it('toda coluna da versão tem leitor nomeado, e o mapa não guarda coluna que sumiu', () => {
    const columns = versionColumns()
    expect(columns.length).toBeGreaterThan(50)
    expect(Object.keys(LEITORES).sort()).toEqual([...columns].sort())
  })

  it('cada coluna tem ao menos um leitor, de uma tarefa conhecida', () => {
    for (const [column, readers] of Object.entries(LEITORES)) {
      expect(readers.length, column).toBeGreaterThan(0)
      for (const reader of readers)
        expect(Object.keys(QUEM_LE), `${column}: ${reader}`).toContain(reader)
    }
  })

  it('os campos de cada seção do desenho têm o leitor combinado no plano', () => {
    expect(LEITORES.trigger_config).toEqual(['2.11a'])
    expect(LEITORES.handoff_notice).toEqual(['2.14'])
    expect(LEITORES.team_pause_minutes).toEqual(['2.14'])
    expect(LEITORES.send_intake_form).toEqual(['2.17'])
    expect(LEITORES.send_payment_details_when).toEqual(['2.17'])
    expect(LEITORES.charge_on_booking).toEqual(['2.11b'])
    expect(LEITORES.register_dependent_at).toEqual(['2.11b'])
    expect(LEITORES.knowledge_scope).toEqual(['2.12-busca'])
    expect(LEITORES.split_max_messages).toEqual(['2.11a'])
    expect(LEITORES.max_actions).toEqual(['2.11a', '2.13'])
    expect(LEITORES.reply_cap_count).toEqual(['2.11a', '2.13'])
  })

  it('as chaves do administrador (e quem e quando) são lidas só pela 2.11b', () => {
    for (const key of [
      'charge_on_booking',
      'charge_on_booking_by',
      'charge_on_booking_at',
      'register_dependent',
      'register_dependent_by',
      'register_dependent_at',
    ]) {
      expect(LEITORES[key as keyof typeof LEITORES], key).toEqual(['2.11b'])
    }
  })
})

// ---- 2.0r: quem diz "lê" lê de verdade; o resto da tela fica "Em breve" (ORDENS 5). ----

const root = process.cwd()
const walk = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) => walk(join(path, name)))
    : [path]
const MOTOR = ['lib/agent', 'workers', 'lib/channels', 'lib/knowledge', 'lib/agenda']
// Só passam o valor adiante (tela, validação, tipos, contrato): não contam como quem lê.
const SO_REPASSAM = new Set([
  'leitores.ts',
  'read.ts',
  'form.ts',
  'validation.ts',
  'actions.ts',
  'contract.ts',
])
// Funções que gravam ou copiam todas as colunas (salvar, duplicar): mencionar a coluna não é lê-la.
const SQL_QUE_GRAVA = new Set([
  'save_ai_agent_draft',
  'duplicate_ai_agent',
  'restore_ai_agent_version',
  'publish_ai_agent',
])

type Fontes = { codigo: string[]; sql: string[] }

const fontesReais = (): Fontes => {
  const arquivos = [
    ...MOTOR.flatMap((dir) => walk(join(root, dir))),
    join(root, 'lib/ai/resolve.ts'),
    join(root, 'lib/ai/choice.ts'),
  ].filter((f) => /\.tsx?$/.test(f) && !SO_REPASSAM.has(basename(f)) && !/\.d\.ts$/.test(f))
  const funcoes: string[] = []
  const dir = join(root, 'supabase/migrations')
  for (const nome of readdirSync(dir).sort()) {
    const sql = readFileSync(join(dir, nome), 'utf8')
    const inicios = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w.]+)\s*\(/gi)]
    for (const inicio of inicios) {
      const funcao = (inicio[1] as string).split('.').pop() as string
      if (SQL_QUE_GRAVA.has(funcao)) continue
      // Do `create function` ao fim do corpo ($$ ... $$): não pega o resto da migration.
      const corpo = sql.slice(inicio.index)
      const abre = /\$\w*\$/.exec(corpo)
      const fecha = abre ? corpo.indexOf(abre[0], abre.index + abre[0].length) : -1
      funcoes.push(fecha < 0 ? corpo : corpo.slice(0, fecha))
    }
  }
  return { codigo: arquivos.map((f) => readFileSync(f, 'utf8')), sql: funcoes }
}

const camel = (nome: string) => nome.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())

/** Colunas que alguma tarefa publicada (fora o ciclo de vida) diz ler e nenhum arquivo do motor lê. */
function colunasSemLeitor(
  mapa: Record<string, readonly string[]>,
  publicadas: readonly string[],
  fontes: Fontes,
): string[] {
  return Object.entries(mapa)
    .filter(([, leitores]) => leitores.some((l) => l !== '2.9' && publicadas.includes(l)))
    .filter(([coluna]) => {
      const nome = new RegExp(`\\b(${coluna}|${camel(coluna)})\\b`)
      return ![...fontes.codigo, ...fontes.sql].some((texto) => nome.test(texto))
    })
    .map(([coluna]) => coluna)
}

describe('varredura: tarefa publicada que diz ler a coluna lê de verdade', () => {
  it('toda coluna lida por tarefa publicada aparece no motor ou em função de leitura do banco', () => {
    expect(colunasSemLeitor(LEITORES, PUBLICADAS, fontesReais())).toEqual([])
  })

  it('sabotagem: renomear o campo no leitor derruba a varredura', () => {
    const fontes: Fontes = { codigo: ['const a = agent.typing_indicator_renomeado'], sql: [] }
    expect(colunasSemLeitor({ typing_indicator: ['2.11a'] }, PUBLICADAS, fontes)).toEqual([
      'typing_indicator',
    ])
    expect(
      colunasSemLeitor({ typing_indicator: ['2.11a'] }, PUBLICADAS, {
        codigo: ['const a = agent.typingIndicator'],
        sql: [],
      }),
    ).toEqual([])
  })

  it('sabotagem: coluna morta mapeada a tarefa publicada derruba; a não publicada não é cobrada', () => {
    const fontes: Fontes = { codigo: ['nada aqui'], sql: [] }
    expect(colunasSemLeitor({ coluna_morta: ['2.11a'] }, PUBLICADAS, fontes)).toEqual([
      'coluna_morta',
    ])
    expect(colunasSemLeitor({ coluna_morta: ['2.14'] }, PUBLICADAS, fontes)).toEqual([])
    // Só ciclo de vida (telas de versão) não precisa de leitor no motor.
    expect(colunasSemLeitor({ published_at: ['2.9'] }, PUBLICADAS, fontes)).toEqual([])
  })

  it('o mapa: o turno busca no conhecimento (2.12e) e as travas da 2.13 leem o limite e os tokens', () => {
    expect(PUBLICADAS).toContain('2.12-busca')
    expect(PUBLICADAS).toContain('2.13')
    for (const coluna of [
      'knowledge_source_ids',
      'knowledge_scope',
      'knowledge_mode',
      'knowledge_threshold',
    ])
      expect(LEITORES[coluna as keyof typeof LEITORES], coluna).toEqual(['2.12-busca'])
    expect(LEITORES.reply_cap_pause_minutes).toEqual(['2.13'])
  })
})

describe('semEfeito: fonte única do "tem efeito" da tela', () => {
  const OS_20 = [
    'image_vision_enabled',
    'audio_transcription_enabled',
    'handoff_keywords',
    'handoff_legal_enabled',
    'handoff_sentiment_enabled',
    'handoff_notice',
    'team_pause_minutes',
    'phone_commands_enabled',
    'auto_return_enabled',
    'resume_after_return',
    'ignored_phone_phrases',
    'send_intake_form',
    'send_intake_form_when',
    'send_payment_details',
    'send_payment_details_when',
    'charge_on_booking',
    'register_dependent',
  ] as const

  it('as colunas que seguem sem efeito são "em breve"', () => {
    for (const coluna of OS_20) expect(semEfeito(coluna), coluna).toBe(true)
  })

  it('o que já tem leitor publicado continua ligável', () => {
    for (const coluna of [
      'system_prompt',
      'max_steps',
      'typing_indicator',
      'split_messages',
      'reply_rest_ms',
      'max_actions',
      'status',
      'knowledge_scope',
      'knowledge_source_ids',
      'knowledge_mode',
      'knowledge_threshold',
    ] as const)
      expect(semEfeito(coluna), coluna).toBe(false)
  })

  it('quando a tarefa dona publica, o controle liga sozinho (leitor passa a estar em PUBLICADAS)', () => {
    expect(semEfeito('knowledge_scope')).toBe(false)
    // 2.13 (PR A): o teto pausa a IA e o limite de tokens corta o turno.
    expect(semEfeito('reply_cap_pause_minutes')).toBe(false)
    expect(semEfeito('token_budget')).toBe(false)
    expect(semEfeito('handoff_keywords')).toBe(true)
  })
})

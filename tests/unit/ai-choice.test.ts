// Qual IA cada uso roda (2.6c): decisão pura, sem banco.
import { describe, expect, it } from 'vitest'
import { decidePoint, usesByCredential, type Candidate } from '@/lib/ai/choice'
import type { AiPoint } from '@/lib/ai/points'

const make = (
  source: Candidate['source'],
  origin: Candidate['origin'],
  extra: Partial<Candidate> = {},
): Candidate => ({
  source,
  origin,
  credentialId: `${source}-${origin}`,
  provider: 'openai',
  model: 'modelo-a',
  enabled: true,
  validated: true,
  ...extra,
})

const decide = (
  candidates: Candidate[],
  opts: { point?: AiPoint; moduleOn?: boolean; ownKeysFirst?: boolean } = {},
) =>
  decidePoint({
    point: opts.point ?? 'agent_turn',
    moduleOn: opts.moduleOn ?? true,
    ownKeysFirst: opts.ownKeysFirst ?? false,
    candidates,
  })
const ids = (steps: { credentialId: string }[]) => steps.map((s) => s.credentialId)

describe('decidePoint: rótulo de origem', () => {
  it.each([
    ['own', 'point', 'point'],
    ['own', 'default', 'orgDefault'],
    ['included', 'default', 'included'],
    ['included', 'point', 'includedByPlatform'],
  ] as const)('%s + %s vira %s', (source, origin, label) => {
    const result = decide([make(source, origin)])
    expect(result.label).toBe(label)
    expect(result.chosen).toEqual({ ...make(source, origin), ready: true })
    expect(result.steps).toEqual([result.chosen])
  })

  it('módulo desligado: moduleOff, sem escolhida nem degraus', () => {
    expect(decide([make('included', 'default')], { moduleOn: false })).toEqual({
      label: 'moduleOff',
      chosen: null,
      steps: [],
    })
  })

  it('sem candidato: attention', () => {
    expect(decide([])).toEqual({ label: 'attention', chosen: null, steps: [] })
  })
})

describe('decidePoint: ordem e degraus', () => {
  const both = [make('own', 'default'), make('included', 'default')]

  it('IA incluída antes da chave da clínica', () => {
    const result = decide(both)
    expect(ids(result.steps)).toEqual(['included-default', 'own-default'])
    expect(result.label).toBe('included')
  })

  it('o interruptor "minhas chaves primeiro" inverte', () => {
    const result = decide(both, { ownKeysFirst: true })
    expect(ids(result.steps)).toEqual(['own-default', 'included-default'])
    expect(result.label).toBe('orgDefault')
  })

  it('um degrau por fonte: a escolha do uso vence o padrão', () => {
    const result = decide([
      make('own', 'default'),
      make('included', 'default'),
      make('own', 'point'),
      make('included', 'point'),
    ])
    expect(ids(result.steps)).toEqual(['included-point', 'own-point'])
  })

  it('a escolha do uso vence o padrão mesmo sem estar pronta', () => {
    const result = decide([make('own', 'default'), make('own', 'point', { enabled: false })])
    expect(ids(result.steps)).toEqual(['own-point'])
    expect(result.label).toBe('attention')
  })

  it.each(['kb_index', 'kb_search', 'audio_transcribe', 'records_transcribe'] as const)(
    'uso especialista (%s) ignora o padrão',
    (point) => {
      expect(decide(both, { point })).toEqual({ label: 'attention', chosen: null, steps: [] })
      const result = decide([...both, make('own', 'point')], { point })
      expect(ids(result.steps)).toEqual(['own-point'])
      expect(result.label).toBe('point')
    },
  )
})

describe('decidePoint: pronto exige chave ativa e validada', () => {
  it.each([
    ['desativada', { enabled: false }],
    ['não validada', { validated: false }],
  ])('%s: não é escolhida, mas continua nos degraus', (_, extra) => {
    const result = decide([make('own', 'default', extra)])
    expect(result.label).toBe('attention')
    expect(result.chosen).toBeNull()
    expect(result.steps).toMatchObject([{ credentialId: 'own-default', ready: false }])
  })

  it('escolhe o primeiro degrau pronto, com o rótulo dele', () => {
    const result = decide([
      make('included', 'default', { validated: false }),
      make('own', 'default'),
    ])
    expect(result.label).toBe('orgDefault')
    expect(result.chosen).toMatchObject({ credentialId: 'own-default', ready: true })
    expect(result.steps.map((s) => s.ready)).toEqual([false, true])
  })
})

describe('usesByCredential', () => {
  it('junta os usos de cada chave', () => {
    const rows = [
      { credential_id: 'a', use: 'default' },
      { credential_id: 'b', use: 'kb_index' },
      { credential_id: 'a', use: 'agent_turn' },
    ]
    expect(usesByCredential(rows)).toEqual(
      new Map([
        ['a', ['default', 'agent_turn']],
        ['b', ['kb_index']],
      ]),
    )
  })

  it('sem linhas, mapa vazio', () => {
    expect(usesByCredential([])).toEqual(new Map())
  })
})

describe('decidePoint: modelo próprio do agente (2.9)', () => {
  it('na chave da clínica, a escolha do agente vem antes da do uso', () => {
    const result = decide([make('own', 'point'), make('own', 'agent'), make('own', 'default')], {
      ownKeysFirst: true,
    })
    expect(ids(result.steps)).toEqual(['own-agent'])
  })

  it('a IA incluída continua com o modelo da plataforma', () => {
    const result = decide([make('included', 'default'), make('own', 'agent')])
    expect(ids(result.steps)).toEqual(['included-default', 'own-agent'])
  })
})

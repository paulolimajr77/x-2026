// As linhas do banco (IA incluída de uma clínica) no formato das telas de IA (puro).
import type { KeyView } from '@/components/settings/ai/KeysView'
import {
  followsDefault,
  type Choice,
  type CredentialOption,
  type UseView,
} from '@/components/settings/ai/view'
import type { AiProvider } from '@/lib/ai/catalog'
import type { CatalogModel } from '@/lib/ai/catalog-sync/picker'
import { decidePoint, usesByCredential } from '@/lib/ai/choice'
import { AI_POINTS, POINTS } from '@/lib/ai/points'
import type { Database } from '@/lib/supabase/types'

type Rows<F extends 'platform_ai_credentials_of' | 'platform_ai_choices_of'> =
  Database['public']['Functions'][F]['Returns']

export type IncludedAiView = {
  keys: KeyView[]
  credentials: CredentialOption[]
  uses: UseView[]
  orgDefault: Choice | null
  /** Usos que seguem o modelo padrão. */
  followers: number
}

export function includedAiView(
  credentials: Rows<'platform_ai_credentials_of'>,
  choices: Rows<'platform_ai_choices_of'>,
  enabledModules: ReadonlySet<string>,
  catalogs: Partial<Record<string, CatalogModel[]>> = {},
): IncludedAiView {
  // Uso nulo = o padrão (os tipos gerados não sabem que a coluna aceita nulo).
  const standard = choices.find((c) => !c.point)

  const uses = AI_POINTS.map((point): UseView => {
    const moduleOn = enabledModules.has(POINTS[point].module)
    const mine = choices.find((c) => c.point === point)
    const candidates = [mine, standard].flatMap((choice) => {
      const key = credentials.find((k) => k.id === choice?.credential_id)
      if (!choice || !key) return []
      return [
        {
          source: 'included' as const,
          origin: choice === mine ? ('point' as const) : ('default' as const),
          credentialId: key.id,
          provider: key.provider as AiProvider,
          model: choice.model,
          enabled: key.enabled,
          validated: Boolean(key.validated_at),
        },
      ]
    })
    const decision = decidePoint({ point, moduleOn, ownKeysFirst: false, candidates })
    const step = decision.steps[0]
    return {
      point,
      moduleOn,
      label: decision.label,
      now: decision.chosen ? { model: decision.chosen.model, source: 'included' } : null,
      own: step
        ? { credentialId: step.credentialId, model: step.model, fromPoint: step.origin === 'point' }
        : null,
    }
  })

  const followers = uses.filter((u) =>
    followsDefault(
      u.point,
      u.moduleOn,
      choices.some((c) => c.point === u.point),
    ),
  ).length
  const byKey = usesByCredential(
    choices.map((c) => ({ credential_id: c.credential_id, use: c.point || 'default' })),
  )

  return {
    keys: credentials.map((c): KeyView => {
      const where = byKey.get(c.id) ?? []
      return {
        id: c.id,
        label: c.label,
        // Os textos do banco são os dos checks.
        provider: c.provider as AiProvider,
        last4: c.key_last4,
        enabled: c.enabled,
        validated: Boolean(c.validated_at),
        error: (c.validation_error as KeyView['error']) || null,
        models: c.models_available?.length ?? null,
        uses: where,
        usedBy: where.reduce((n, use) => n + (use === 'default' ? followers : 1), 0),
      }
    }),
    credentials: credentials.map((c) => ({
      id: c.id,
      label: c.label,
      provider: c.provider as AiProvider,
      models: c.models_available ?? [],
      enabled: c.enabled,
      catalog: catalogs[c.provider],
    })),
    uses,
    orgDefault: standard ? { credentialId: standard.credential_id, model: standard.model } : null,
    followers,
  }
}

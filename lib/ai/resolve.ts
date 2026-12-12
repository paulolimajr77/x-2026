// SÓ SERVIDOR. Monta os degraus (assinatura → chave própria → plataforma) de um uso de IA, já
// decifrados. Quem tenta um por um é o callModel (2.7).
// `organizationId` vem da linha do job ou de getActiveOrg(), NUNCA de texto recebido: o cliente
// aqui é service_role e atravessa clínicas.
import 'server-only'
import { decryptSecret } from '@/lib/crypto/aes-gcm'
import type { ModuleKey } from '@/lib/modules/catalog'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { orgKeyContext, platformKeyContext, POINT_MODULE } from './catalog'
import type { AiPoint, AiProvider } from './catalog'

export type AiStep =
  | {
      usable: true
      source: 'subscription' | 'own' | 'platform'
      provider: AiProvider | 'openai_subscription'
      model: string
      apiKey: string
      baseUrl: string | null
    }
  | {
      usable: false
      source: 'subscription' | 'own'
      reason: 'own_key_disabled' | 'key_unreadable' | 'subscription_expired'
    }

export type AiResolution =
  | {
      ok: true
      organizationId: string
      point: AiPoint
      moduleKey: ModuleKey
      allowanceUsdCents: number | null
      steps: AiStep[]
    }
  | { ok: false; reason: 'org_inactive' | 'module_off' | 'not_configured' }

type ConfigRow = {
  rank: number | null
  status: 'ok' | 'own_key_disabled' | 'org_inactive' | 'module_off' | 'not_configured'
  source: 'subscription' | 'own' | 'platform' | null
  provider: AiProvider
  model: string
  base_url: string | null
  api_key_ciphertext: string | null
  allowance_usd_cents: number | null
}

function toStep(row: ConfigRow, orgId: string, env: NodeJS.ProcessEnv): AiStep | null {
  const { provider, model } = row
  const source = row.source!
  if (source !== 'platform' && row.status === 'own_key_disabled') {
    return { usable: false, source, reason: 'own_key_disabled' }
  }
  const step = (apiKey: string): AiStep => ({
    usable: true,
    source,
    provider,
    model,
    apiKey,
    baseUrl: row.base_url,
  })

  if (row.api_key_ciphertext) {
    const context =
      source === 'platform' ? platformKeyContext(provider) : orgKeyContext(orgId, provider)
    try {
      return step(decryptSecret(row.api_key_ciphertext, env.APP_ENCRYPTION_KEY ?? '', context))
    } catch {
      // Sem o erro original: nada de cifrado nem chave no log.
      console.warn(`[ai] chave ilegível: clínica ${orgId}, origem ${source}, ${provider}`)
    }
  } else if (source === 'platform' && provider === 'openai' && env.OPENAI_API_KEY) {
    return step(env.OPENAI_API_KEY)
  }
  return source === 'platform' ? null : { usable: false, source, reason: 'key_unreadable' }
}

export async function resolveAiChain(
  db: AppSupabaseClient,
  organizationId: string,
  point: AiPoint,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AiResolution> {
  const { data, error } = await db.rpc('ai_config_for_call', {
    p_org: organizationId,
    p_point: point,
  })
  if (error) throw new Error(`ai_config_for_call falhou: ${error.code}`)

  const rows = ([...(data ?? [])] as ConfigRow[]).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
  const blocked = rows[0]?.status
  if (blocked === 'org_inactive' || blocked === 'module_off' || blocked === 'not_configured') {
    return { ok: false, reason: blocked }
  }
  const steps = rows.flatMap((row) => toStep(row, organizationId, env) ?? [])
  if (!steps.length) return { ok: false, reason: 'not_configured' }
  return {
    ok: true,
    organizationId,
    point,
    moduleKey: POINT_MODULE[point],
    allowanceUsdCents: rows[0].allowance_usd_cents,
    steps,
  }
}

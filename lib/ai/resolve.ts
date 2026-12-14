// SÓ SERVIDOR. Monta os degraus (IA incluída e chave própria, na ordem da clínica) de um uso de IA,
// já decifrados. Quem tenta um por um é o callModel (2.7).
// `organizationId` vem da linha do job ou de getActiveOrg(), NUNCA de texto recebido: o cliente
// aqui é service_role e atravessa clínicas.
import 'server-only'
import { decryptSecret } from '@/lib/crypto/aes-gcm'
import type { ModuleKey } from '@/lib/modules/catalog'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { includedKeyContext, orgKeyContext, type AiProvider } from './catalog'
import { decidePoint, type AiOrigin, type AiSource, type Candidate } from './choice'
import { POINTS, type AiPoint } from './points'

export type AiStep =
  | {
      usable: true
      source: AiSource
      origin: AiOrigin
      credentialId: string
      provider: AiProvider
      model: string
      apiKey: string
      baseUrl: string | null
    }
  | {
      usable: false
      source: 'own'
      reason: 'own_key_disabled' | 'not_validated' | 'key_unreadable'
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
  status: 'ok' | 'org_inactive' | 'module_off' | 'not_configured'
  source: AiSource
  origin: AiOrigin
  credential_id: string
  provider: AiProvider
  model: string
  base_url: string | null
  api_key_ciphertext: string | null
  enabled: boolean
  validated: boolean
  allowance_usd_cents: number | null
  own_keys_first: boolean
}

type Step = Candidate & { ready: boolean; baseUrl: string | null; ciphertext: string | null }

function toStep(step: Step, orgId: string, env: NodeJS.ProcessEnv): AiStep | null {
  const { source, origin, credentialId, provider, model, baseUrl, ciphertext } = step
  if (step.ready && ciphertext) {
    const context =
      source === 'included'
        ? includedKeyContext(orgId, credentialId)
        : orgKeyContext(orgId, provider)
    try {
      const apiKey = decryptSecret(ciphertext, env.APP_ENCRYPTION_KEY ?? '', context)
      return { usable: true, source, origin, credentialId, provider, model, apiKey, baseUrl }
    } catch {
      // Sem o erro original: nada de cifrado nem chave no log.
    }
  }
  const off = step.validated ? 'key_unreadable' : 'not_validated'
  const reason = step.enabled ? off : 'own_key_disabled'
  if (source === 'included' || reason === 'key_unreadable') {
    console.warn(`[ai] chave fora de uso (${reason}): clínica ${orgId}, ${source}, ${provider}`)
  }
  // A IA incluída é da plataforma: fora de uso, a clínica nem a vê.
  return source === 'included' ? null : { usable: false, source, reason }
}

export async function resolveAiChain(
  db: AppSupabaseClient,
  organizationId: string,
  point: AiPoint,
  env: NodeJS.ProcessEnv = process.env,
  // Modelo próprio do agente (versão publicada): só conversa e "Testar".
  agentId?: string,
): Promise<AiResolution> {
  const { data, error } = await db.rpc('ai_config_for_call', {
    p_org: organizationId,
    p_point: point,
  })
  if (error) throw new Error(`ai_config_for_call falhou: ${error.code}`)

  // O gerador não sabe que colunas voltam nulas nem os valores que o SQL devolve.
  const rows = (data ?? []) as ConfigRow[]
  const first = rows[0]
  if (!first) return { ok: false, reason: 'not_configured' }
  if (first.status !== 'ok') return { ok: false, reason: first.status }

  if (agentId && (point === 'agent_turn' || point === 'agent_preview')) {
    const agent = await db.rpc('ai_agent_candidate', { p_org: organizationId, p_agent: agentId })
    if (agent.error) throw new Error(`ai_agent_candidate falhou: ${agent.error.code}`)
    rows.push(...((agent.data ?? []) as ConfigRow[]))
  }

  const decision = decidePoint({
    point,
    moduleOn: true,
    ownKeysFirst: first.own_keys_first,
    candidates: rows.map((row) => ({
      ...row,
      credentialId: row.credential_id,
      baseUrl: row.base_url,
      ciphertext: row.api_key_ciphertext,
    })),
  })
  const steps = decision.steps.flatMap((step) => toStep(step, organizationId, env) ?? [])
  if (!steps.length) return { ok: false, reason: 'not_configured' }
  return {
    ok: true,
    organizationId,
    point,
    moduleKey: POINTS[point].module,
    allowanceUsdCents: first.allowance_usd_cents,
    steps,
  }
}

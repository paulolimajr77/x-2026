'use client'
// Camadas de segurança que a clínica liga ou desliga (2.13 P9). Vale para todos os agentes e grava
// na hora; só o administrador que publica altera (o banco confere de novo).
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Card } from '@/components/ui/card'
import { camadaLigada, type Camada, type CamadasDaOrg } from '@/lib/agent/guards/camadas-da-org'
import { setGuardrailLayer } from '@/lib/ai/agents/actions'
import { useAgentError } from '../use-agent-error'
import { SwitchRow } from './parts'

/** As camadas que dependem de modelo ficam desabilitadas sem IA disponível para o ponto delas. */
export type Guardrails = { layers: CamadasDaOrg; aiReady: boolean }

const LAYERS: { layer: Camada; key: 'jailbreak' | 'semantic' | 'dash'; model: boolean }[] = [
  { layer: 'jailbreak', key: 'jailbreak', model: true },
  { layer: 'promessa_semantica', key: 'semantic', model: true },
  { layer: 'estilo:sem_travessao_longo', key: 'dash', model: false },
]

export function LayersCard({ guardrails, canEdit }: { guardrails: Guardrails; canEdit: boolean }) {
  const t = useTranslations('agents.full.safety.layers')
  const message = useAgentError()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const toggle = (layer: Camada, on: boolean) => {
    setError(null)
    startTransition(async () => {
      const result = await setGuardrailLayer(clinic, layer, on)
      if (!result.ok) return setError(message(result.error))
      startTransition(() => router.refresh())
    })
  }

  return (
    <Card className="gap-3 p-5">
      <div>
        <h3 className="text-lg font-bold text-ink">{t('title')}</h3>
        {canEdit ? null : <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>}
      </div>
      {LAYERS.map(({ layer, key, model }) => {
        const noAi = model && !guardrails.aiReady
        const hint = noAi ? t('noAi') : t(`${key}.cost`)
        return (
          <SwitchRow
            key={layer}
            id={`layer-${key}`}
            label={t(`${key}.name`)}
            help={t(`${key}.help`)}
            hint={hint}
            checked={camadaLigada(guardrails.layers, layer) && !noAi}
            disabled={!canEdit || noAi || pending}
            onChange={(on) => toggle(layer, on)}
          />
        )
      })}
      {error ? <Alert variant="danger">{error}</Alert> : null}
    </Card>
  )
}

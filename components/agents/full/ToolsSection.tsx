'use client'
// "O que o agente pode fazer" (B7Config2): nível (Contida, Intermediária, Completa) e ferramenta a
// ferramenta. O nível não é coluna: sai de tool_ids (lib/ai/agents/tools.ts). Porte do ToolPicker.
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { EXECUTED_TOOL_IDS, TURN_FLAG_TOOL_IDS } from '@/lib/agent/turn/executed-tools'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import {
  ALWAYS_ON_TOOLS,
  AGENT_TOOLS,
  levelOfTools,
  toolsForLevel,
  type Level,
  type ToolId,
} from '@/lib/ai/agents/tools'
import { Section, SwitchRow, Tag, type SectionProps } from './parts'

const LEVELS: Level[] = ['contained', 'intermediate', 'complete']
const RANK = { contained: 0, intermediate: 1, complete: 2 }

/** "Marcar" liga e desliga juntos as duas ferramentas de marcação (decisão do achado 6a). */
type Row = { key: string; tools: ToolId[]; mark?: 'attention' }
const AGENDA: Row[] = [
  { key: 'clinic_info', tools: ['clinic_info'] },
  { key: 'search_knowledge', tools: ['search_knowledge'] },
  { key: 'list_services', tools: ['list_services'] },
  { key: 'find_free_slots', tools: ['find_free_slots'] },
  { key: 'book', tools: ['book_appointment', 'find_and_book'] },
  { key: 'reschedule_appointment', tools: ['reschedule_appointment'] },
  { key: 'cancel_appointment', tools: ['cancel_appointment'], mark: 'attention' },
  { key: 'confirm_appointment', tools: ['confirm_appointment'] },
  { key: 'my_appointments', tools: ['my_appointments'] },
  { key: 'set_subject_patient', tools: ['set_subject_patient'] },
  { key: 'set_contact_name', tools: ['set_contact_name'] },
  { key: 'remember_note', tools: ['remember_note'] },
  { key: 'ask_team', tools: ['ask_team'] },
  { key: 'schedule_return', tools: ['schedule_return'] },
]
const MONEY: Row[] = [
  { key: 'service_prices', tools: ['service_prices'] },
  { key: 'package_balance', tools: ['package_balance'] },
  { key: 'open_balance', tools: ['open_balance'] },
  { key: 'propose_sale', tools: ['propose_sale'] },
]

export function ToolsSection({ values, set, locked }: SectionProps) {
  const t = useTranslations('agents.full.tools')
  // O nível escolhido só vive na tela: a coluna não existe (volta a sair das ferramentas ao reabrir).
  const [level, setLevel] = useState<Level>(() => levelOfTools(values.toolIds))
  const chooseLevel = (next: Level) => {
    if (next === level) return
    set({ toolIds: toolsForLevel(values.toolIds, level, next) })
    setLevel(next)
  }
  const on = (row: Row) => row.tools.every((id) => values.toolIds.includes(id))
  const flip = (row: Row, enabled: boolean) =>
    set({
      toolIds: enabled
        ? [...new Set([...values.toolIds, ...row.tools])]
        : values.toolIds.filter((id) => !row.tools.includes(id as ToolId)),
    })
  const render = (row: Row) => {
    const needed = AGENT_TOOLS[row.tools[0]].level
    const blocked = RANK[needed] > RANK[level]
    // Sem execução no turno ainda: não aparece ligável (guarda o valor, mostra "Em breve").
    const soon = !row.tools.every(
      (id) => EXECUTED_TOOL_IDS.includes(id) || TURN_FLAG_TOOL_IDS.includes(id),
    )
    return (
      <SwitchRow
        key={row.key}
        id={`tool-${row.key}`}
        label={t(`items.${row.key}.name` as 'items.clinic_info.name')}
        hint={t(`items.${row.key}.hint` as 'items.clinic_info.hint')}
        mark={
          row.mark ? (
            <Badge variant="warn" className="ml-2">
              {t('attention')}
            </Badge>
          ) : null
        }
        checked={on(row) && !blocked}
        disabled={locked}
        soon={soon}
        help={soon ? t('soonHelp') : undefined}
        tag={
          blocked ? (
            <Tag locked>{t(`levels.${needed}.name` as 'levels.complete.name')}</Tag>
          ) : undefined
        }
        onChange={(enabled) => flip(row, enabled)}
      />
    )
  }
  return (
    <Section id="tools" title={t('title')}>
      <div role="radiogroup" aria-label={t('level')} className="grid gap-3 desk:grid-cols-3">
        {LEVELS.map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={level === key}
            disabled={locked}
            onClick={() => chooseLevel(key)}
            className="flex flex-col gap-1 rounded-xl border bg-card p-4 text-left max-desk:min-h-11 aria-checked:border-2 aria-checked:border-primary aria-checked:bg-primary-soft disabled:opacity-60"
          >
            <span className="font-bold text-ink">
              {t(`levels.${key}.name` as 'levels.complete.name')}
            </span>
            <span className="text-sm text-muted-foreground">
              {t(`levels.${key}.text` as 'levels.complete.text')}
            </span>
          </button>
        ))}
      </div>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="gap-3 p-5">
          <h3 className="text-lg font-bold text-ink">{t('agenda')}</h3>
          {AGENDA.map(render)}
          {ALWAYS_ON_TOOLS.map((id) => (
            <SwitchRow
              key={id}
              id={`tool-${id}`}
              label={t(`alwaysOn.${id}.name` as 'alwaysOn.send_message.name')}
              hint={t('cannotOff')}
              tag={<Tag>{t('always')}</Tag>}
            />
          ))}
        </Card>
        <Card className="gap-3 p-5">
          <div>
            <h3 className="text-lg font-bold text-ink">{t('money')}</h3>
            <p className="text-sm text-muted-foreground">{t('moneyHint')}</p>
          </div>
          {MONEY.map(render)}
        </Card>
      </div>
    </Section>
  )
}

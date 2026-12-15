// Catálogo das ferramentas do agente: só ids e nível mínimo. A execução é da 2.11a/2.11b.
// O pacote inicial é o porte de capacidades-padrao.ts do DeskcommCRM, com o da clínica no lugar
// do "vender". Nada de prontuário nem de escrita em finanças.
export const AGENT_PURPOSES = ['reception', 'confirmation', 'finance', 'support', 'other'] as const

export type AgentPurpose = (typeof AGENT_PURPOSES)[number]

export type Level = 'contained' | 'intermediate' | 'complete'

const contained = { level: 'contained' as Level }
const intermediate = { level: 'intermediate' as Level }

export const AGENT_TOOLS = {
  clinic_info: contained,
  list_services: contained,
  search_knowledge: contained,
  set_subject_patient: contained,
  set_contact_name: contained,
  my_appointments: contained,
  find_free_slots: contained,
  find_and_book: contained,
  book_appointment: contained,
  confirm_appointment: contained,
  reschedule_appointment: contained,
  cancel_appointment: contained,
  schedule_return: contained,
  remember_note: contained,
  ask_team: contained,
  handoff_to_human: contained,
  send_message: contained,
  service_prices: intermediate,
  package_balance: intermediate,
  open_balance: intermediate,
  propose_sale: { level: 'complete' as Level },
}

export type ToolId = keyof typeof AGENT_TOOLS

const ids = Object.keys(AGENT_TOOLS) as ToolId[]
/** Para o z.enum (lista não vazia). */
export const AGENT_TOOL_IDS = ids as [ToolId, ...ToolId[]]
const atContained = ids.filter((id) => AGENT_TOOLS[id].level === 'contained')

const CONFIRMATION: ToolId[] = [
  'my_appointments',
  'find_free_slots',
  'confirm_appointment',
  'reschedule_appointment',
  'cancel_appointment',
  'handoff_to_human',
  'send_message',
]

/** Ferramentas com que um agente novo nasce, pelo propósito. */
export function defaultToolIds(purpose: AgentPurpose): ToolId[] {
  if (purpose === 'confirmation') return CONFIRMATION
  if (purpose === 'finance') return ids.filter((id) => AGENT_TOOLS[id].level !== 'complete')
  return atContained
}

const RANK: Record<Level, number> = { contained: 0, intermediate: 1, complete: 2 }

/** O nível mais alto entre as ferramentas ligadas (o nível não é coluna: sai de tool_ids). */
export function levelOfTools(toolIds: readonly string[]): Level {
  let top: Level = 'contained'
  for (const id of toolIds) {
    const level = AGENT_TOOLS[id as ToolId]?.level
    if (level && RANK[level] > RANK[top]) top = level
  }
  return top
}

/** O que liga ao subir de nível: preços e saldo; a venda só na Completa. Em aberto fica desligado. */
const RAISED: Record<Level, ToolId[]> = {
  contained: [],
  intermediate: ['service_prices', 'package_balance'],
  complete: ['propose_sale'],
}

/** Trocar de nível: descer desliga o que passa do nível; subir liga o padrão dos níveis novos. */
export function toolsForLevel(toolIds: readonly string[], from: Level, to: Level): string[] {
  const kept = toolIds.filter((id) => {
    const level = AGENT_TOOLS[id as ToolId]?.level
    return level && RANK[level] <= RANK[to]
  })
  const added = (['intermediate', 'complete'] as Level[])
    .filter((level) => RANK[level] > RANK[from] && RANK[level] <= RANK[to])
    .flatMap((level) => RAISED[level])
  return [...new Set([...kept, ...added])]
}

/** Sempre ligadas: passar para uma pessoa e responder ao paciente (desenho: "Sempre"). */
export const ALWAYS_ON_TOOLS: ToolId[] = ['handoff_to_human', 'send_message']

// Catálogo das ferramentas do agente: só ids e nível mínimo. A execução é da 2.11a/2.11b.
// O pacote inicial é o porte de capacidades-padrao.ts do DeskcommCRM, com o da clínica no lugar
// do "vender". Nada de prontuário nem de escrita em finanças.
export const AGENT_PURPOSES = ['reception', 'confirmation', 'finance', 'support', 'other'] as const

export type AgentPurpose = (typeof AGENT_PURPOSES)[number]

type Level = 'contained' | 'intermediate' | 'complete'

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

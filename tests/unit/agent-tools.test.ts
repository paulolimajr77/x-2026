import { describe, expect, it } from 'vitest'
import { AGENT_PURPOSES, AGENT_TOOLS, defaultToolIds } from '@/lib/ai/agents/tools'

describe('catálogo de ferramentas do agente', () => {
  // Lista fechada: ferramenta nova exige mexer neste teste (nada de prontuário nem de escrita em
  // finanças entra sem alguém ver).
  it('é exatamente esta lista, com o nível mínimo de cada uma', () => {
    const byLevel = (level: string) =>
      Object.entries(AGENT_TOOLS)
        .filter(([, tool]) => tool.level === level)
        .map(([id]) => id)
        .sort()

    expect(byLevel('contained')).toEqual(
      [
        'ask_team',
        'book_appointment',
        'cancel_appointment',
        'clinic_info',
        'confirm_appointment',
        'find_and_book',
        'find_free_slots',
        'handoff_to_human',
        'list_services',
        'my_appointments',
        'remember_note',
        'reschedule_appointment',
        'schedule_return',
        'search_knowledge',
        'send_message',
        'set_contact_name',
        'set_subject_patient',
      ].sort(),
    )
    expect(byLevel('intermediate')).toEqual(['open_balance', 'package_balance', 'service_prices'])
    expect(byLevel('complete')).toEqual(['propose_sale'])
  })

  it('nenhuma ferramenta é de prontuário', () => {
    for (const id of Object.keys(AGENT_TOOLS)) {
      expect(id).not.toMatch(/record|prontuario|anamnesis|evolution/)
    }
  })

  it('o pacote inicial de cada propósito respeita o nível e inclui falar e passar para pessoa', () => {
    for (const purpose of AGENT_PURPOSES) {
      const ids = defaultToolIds(purpose)
      expect(ids).toEqual(expect.arrayContaining(['send_message', 'handoff_to_human']))
      for (const id of ids) {
        const allowed = purpose === 'finance' ? ['contained', 'intermediate'] : ['contained']
        expect(allowed).toContain(AGENT_TOOLS[id].level)
      }
    }
    expect(defaultToolIds('finance')).toContain('open_balance')
    expect(defaultToolIds('reception')).not.toContain('open_balance')
  })
})

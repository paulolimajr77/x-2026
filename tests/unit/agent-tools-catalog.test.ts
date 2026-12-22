// Catálogo das ferramentas de serviço e preço na tela do agente (2.11b-A): texto do "?" nos dois
// idiomas, e só as ferramentas que o turno executa ficam ligáveis.
import { describe, expect, it } from 'vitest'
import { EXECUTED_TOOL_IDS } from '@/lib/agent/turn/executed-tools'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

describe('ferramentas de serviço e preço', () => {
  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])('%s: o "?" explica o que a ferramenta mostra e que a IA não calcula', (_l, m) => {
    const items = m.agents.full.tools.items
    expect(items.list_services.hint).toMatch(/quem faz/)
    expect(items.list_services.hint).toMatch(/packs/)
    expect(items.service_prices.hint).toMatch(/não calcula/)
  })

  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])(
    '%s: o "?" das leituras da agenda e do paciente diz o que fazem e o que não fazem',
    (_l, m) => {
      const items = m.agents.full.tools.items
      expect(items.find_free_slots.hint).toMatch(/não marca/)
      expect(items.set_subject_patient.hint).toMatch(/nascimento/)
      expect(items.my_appointments.hint).toMatch(/sem notas nem valores/)
      for (const id of [
        'find_free_slots',
        'my_appointments',
        'set_subject_patient',
        'package_balance',
        'open_balance',
      ] as const) {
        expect(items[id].hint.length).toBeGreaterThan(60)
      }
    },
  )

  it('as leituras executam; as de escrita seguem "Em breve"', () => {
    expect(EXECUTED_TOOL_IDS).toEqual(
      expect.arrayContaining([
        'list_services',
        'service_prices',
        'find_free_slots',
        'my_appointments',
        'set_subject_patient',
        'package_balance',
        'open_balance',
      ]),
    )
    for (const id of ['book_appointment', 'propose_sale']) {
      expect(EXECUTED_TOOL_IDS).not.toContain(id)
    }
  })
})

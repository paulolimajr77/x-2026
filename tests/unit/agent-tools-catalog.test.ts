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

  it('as outras ferramentas da 2.11b seguem "Em breve", só estas duas executam', () => {
    expect(EXECUTED_TOOL_IDS).toEqual(expect.arrayContaining(['list_services', 'service_prices']))
    for (const id of [
      'find_free_slots',
      'my_appointments',
      'set_subject_patient',
      'package_balance',
      'open_balance',
      'book_appointment',
      'propose_sale',
    ]) {
      expect(EXECUTED_TOOL_IDS).not.toContain(id)
    }
  })
})

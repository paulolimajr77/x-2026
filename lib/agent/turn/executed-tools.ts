// Ferramentas do catálogo que o turno da IA já executa (lista única: a tela do agente lê daqui).
// Quem não está aqui aparece desabilitado, com "Em breve", no editor (lei 3e.4: controle que não
// funciona não aparece ligável). Ao ganhar execução em `tools.ts`/`knowledge.ts`, entra aqui.
export const EXECUTED_TOOL_IDS: readonly string[] = [
  'clinic_info',
  'search_knowledge',
  'send_message',
  'handoff_to_human',
  'list_services',
  'service_prices',
  'find_free_slots',
  'set_subject_patient',
  'my_appointments',
  'package_balance',
  'open_balance',
]

// Chaves que não são ferramenta do modelo mas mudam o turno, e por isso a tela mostra ligáveis. Vazia desde a
// 2.11b-A: `service_prices` (a chave da trava comercial, `restrictsCommerce`) passou a ser ferramenta executada.
export const TURN_FLAG_TOOL_IDS: readonly string[] = []

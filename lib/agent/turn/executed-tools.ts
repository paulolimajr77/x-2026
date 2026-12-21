// Ferramentas do catálogo que o turno da IA já executa (lista única: a tela do agente lê daqui).
// Quem não está aqui aparece desabilitado, com "Em breve", no editor (lei 3e.4: controle que não
// funciona não aparece ligável). Ao ganhar execução em `tools.ts`/`knowledge.ts`, entra aqui.
export const EXECUTED_TOOL_IDS: readonly string[] = [
  'clinic_info',
  'search_knowledge',
  'send_message',
  'handoff_to_human',
]

// Não são ferramenta do modelo, mas ligar/desligar muda o turno (`restrictsCommerce`: sem ela, o agente
// Contido manda valor à equipe), então a tela a mostra ligável.
export const TURN_FLAG_TOOL_IDS: readonly string[] = ['service_prices']

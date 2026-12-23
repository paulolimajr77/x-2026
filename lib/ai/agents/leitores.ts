// Mapa "campo → quem lê" da versão do agente (tarefa 2.10a). Lição do Deskcomm: controle que a tela
// oferece e nenhum código lê mente para quem configurou (a tela gravava `business_hours` e o motor
// respondia às 21h55 com a janela 08–18). Toda coluna da versão tem leitor nomeado aqui; o teste
// `tests/unit/agent-leitores.test.ts` falha se a tabela ganhar coluna fora do mapa. A tarefa que passa
// a ler a coluna tira o próprio nome da lista dela (ou o de outra que já lê continua).
// FONTE ÚNICA DO "TEM EFEITO" (2.0r): a tela só deixa ligar o controle cuja coluna tem leitor em
// `PUBLICADAS`; os demais aparecem "Em breve" (ORDENS 5). A tarefa que passa a ler uma coluna entra em
// `PUBLICADAS` no próprio PR e o controle liga sozinho. O teste de varredura confere que quem diz "lê"
// lê de verdade (`tests/unit/agent-leitores.test.ts`).
import type { Database } from '@/lib/supabase/database.types'

type VersionColumn = keyof Database['public']['Tables']['ai_agent_versions']['Row']

/** Tarefa do plano da Onda 2 que lê o campo; '2.9' = já lido (estrutura e ciclo de vida). */
export const QUEM_LE = {
  '2.9': 'Telas de versões, comparar, publicar e voltar (já entregue)',
  '2.11a': 'Turno do agente: escolha do agente, janela, aviso, bolhas, atraso, ferramentas',
  '2.11b': 'Agendar pela IA: ferramentas que mexem em agenda, cobrança e cadastro',
  '2.12b': 'Indexar e buscar materiais (o "Testar busca")',
  '2.12-busca': 'Busca no conhecimento dentro do turno do agente',
  pendente: 'Ainda sem leitor: áudio e imagem no turno do agente',
  '2.13': 'Freios de segurança: passos, ações, tamanho da resposta, orçamento, limite de conversa',
  '2.14': 'Passar para uma pessoa: palavras, aviso, pausa, comandos do celular, devolução',
  '2.17': 'Depois de marcar: formulário de cadastro e dados de pagamento',
  '2.2r': 'Conserto da 2.2: ritmo de envio (intervalo e descanso entre respostas)',
} as const

type Leitor = keyof typeof QUEM_LE

/** Tarefas cuja leitura já está em produção. `'2.9'` = estrutura e ciclo de vida das versões. */
export const PUBLICADAS: readonly Leitor[] = ['2.9', '2.11a', '2.12b', '2.2r', '2.12-busca', '2.13']

const ciclo = ['2.9'] as const
const turno = ['2.11a'] as const
const freios = ['2.11a', '2.13'] as const
const materiais = ['2.12-busca'] as const
const semLeitor = ['pendente'] as const
const passagem = ['2.14'] as const
const ritmo = ['2.11a', '2.2r'] as const
const depoisDeMarcar = ['2.17'] as const
const chaveDaClinica = ['2.11b'] as const

export const LEITORES = {
  // Estrutura e ciclo de vida.
  id: ciclo,
  organization_id: ciclo,
  agent_id: ciclo,
  version_number: ciclo,
  status: ciclo,
  note: ciclo,
  published_at: ciclo,
  published_by: ciclo,
  superseded_at: ciclo,
  created_at: ciclo,
  created_by: ciclo,
  updated_at: ciclo,
  // Quem é, Inteligência, Número, Quando entra em ação, O que pode fazer.
  display_name: turno,
  system_prompt: turno,
  credential_id: turno,
  provider: turno,
  model: turno,
  // Chaves: audience, business_hours_only, use_holidays, after_hours(+_notice), origin_channel_ids e
  // exclude_origin_channel_ids (2.10b; quem lê é o `pickAgent` da 2.11a e a exclusão vence a lista).
  trigger_config: turno,
  tool_ids: ['2.11a', '2.11b'],
  // Passar para uma pessoa.
  handoff_keywords: passagem,
  handoff_tool_enabled: passagem,
  handoff_legal_enabled: passagem,
  handoff_sentiment_enabled: passagem,
  handoff_notice: passagem,
  team_pause_minutes: passagem,
  phone_commands_enabled: passagem,
  auto_return_enabled: passagem,
  resume_after_return: passagem,
  ignored_phone_phrases: passagem,
  // Estilo de resposta.
  inbound_debounce_ms: turno,
  typing_indicator: turno,
  split_messages: turno,
  split_max_messages: turno,
  split_max_chars: turno,
  image_vision_enabled: semLeitor,
  audio_transcription_enabled: semLeitor,
  reply_min_interval_ms: ritmo,
  reply_rest_ms: ritmo,
  // Materiais: o turno busca e lê (`lib/agent/turn/knowledge.ts`, 2.12e).
  knowledge_scope: materiais,
  knowledge_source_ids: materiais,
  knowledge_mode: materiais,
  knowledge_threshold: materiais,
  knowledge_required: materiais,
  // Depois de marcar.
  send_intake_form: depoisDeMarcar,
  send_intake_form_when: depoisDeMarcar,
  send_payment_details: depoisDeMarcar,
  send_payment_details_when: depoisDeMarcar,
  // Chaves da clínica (lei 5): só o administrador liga; quem lê é o agente que agenda.
  charge_on_booking: chaveDaClinica,
  charge_on_booking_by: chaveDaClinica,
  charge_on_booking_at: chaveDaClinica,
  register_dependent: chaveDaClinica,
  register_dependent_by: chaveDaClinica,
  register_dependent_at: chaveDaClinica,
  // Freios de segurança, limite de conversa e apresentação.
  max_steps: freios,
  max_actions: freios,
  max_reply_chars: freios,
  cost_budget_micros: freios,
  history_message_window: freios,
  history_token_window: freios,
  reply_cap_count: freios,
  reply_cap_minutes: freios,
  reply_cap_pause_minutes: ['2.13'],
  greeting: freios,
  token_budget: ['2.13'],
} as const satisfies Record<VersionColumn, readonly Leitor[]>

/** Nenhuma tarefa publicada lê a coluna: o controle fica desabilitado, "Em breve". */
export function semEfeito(coluna: keyof typeof LEITORES): boolean {
  return !(LEITORES[coluna] as readonly Leitor[]).some((leitor) => PUBLICADAS.includes(leitor))
}

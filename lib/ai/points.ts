// O único registro de usos ("pontos") de IA. app.ai_point_module e app.ai_provider_serves
// (20261212000570_ai_credentials_deskcomm.sql) espelham esta tabela.
import type { ModuleKey } from '@/lib/modules/catalog'
import type { AiProvider } from './catalog'

export const AI_ROLES = ['attend', 'understand', 'memory', 'media', 'improve', 'team'] as const

export type AiRole = (typeof AI_ROLES)[number]

export const AI_POINTS = [
  'agent_turn',
  'agent_preview',
  'followup_turn',
  'conversation_classify',
  'memory_summarize',
  'kb_index',
  'kb_search',
  'audio_transcribe',
  'image_describe',
  'improve_judge',
  'improve_distill',
  'assistant',
  'records_draft',
  'records_transcribe',
] as const

export type AiPoint = (typeof AI_POINTS)[number]

/**
 * Pontos que nenhum código chama ainda (varredura de 16/12, ORDENS 5): a tela os mostra "Em breve" e
 * sem escolha de modelo. A tarefa que passa a chamar o ponto o tira daqui; `tests/unit/ai-points.test.ts`
 * obriga.
 */
export const PONTOS_SEM_CHAMADOR: readonly AiPoint[] = [
  'audio_transcribe',
  'image_describe',
  'followup_turn',
  'conversation_classify',
  'memory_summarize',
  'improve_judge',
  'improve_distill',
  'assistant',
  'records_draft',
  'records_transcribe',
]

/** Só o "Testar busca" usa o ponto; o turno do agente ainda não busca (some com a 2.12-busca). */
export const PONTOS_SO_NO_TESTE: readonly AiPoint[] = ['kb_search']

type Point = { role: AiRole; module: ModuleKey; specialist: 'embedding' | 'transcription' | null }

const point = (
  role: AiRole,
  module: ModuleKey = 'ai_agent',
  specialist: Point['specialist'] = null,
): Point => ({ role, module, specialist })

export const POINTS: Record<AiPoint, Point> = {
  agent_turn: point('attend'),
  agent_preview: point('attend'),
  followup_turn: point('attend'),
  conversation_classify: point('understand'),
  memory_summarize: point('understand'),
  kb_index: point('memory', 'ai_agent', 'embedding'),
  kb_search: point('memory', 'ai_agent', 'embedding'),
  audio_transcribe: point('media', 'ai_agent', 'transcription'),
  image_describe: point('media'),
  improve_judge: point('improve'),
  improve_distill: point('improve'),
  assistant: point('team', 'internal_assistant'),
  records_draft: point('team', 'ai_records'),
  records_transcribe: point('team', 'ai_records', 'transcription'),
}

// Nem todo provedor tem embeddings ou transcrição.
const SPECIALIST_PROVIDERS: readonly AiProvider[] = ['openai', 'google', 'custom']
export const providerServes = (id: AiPoint, provider: AiProvider): boolean =>
  !POINTS[id].specialist || SPECIALIST_PROVIDERS.includes(provider)

const SPECIALIST_MODELS = { embedding: /embed/i, transcription: /whisper|transcribe/i }
export function filterModels(id: AiPoint, models: string[]): string[] {
  const { specialist } = POINTS[id]
  return specialist ? models.filter((m) => SPECIALIST_MODELS[specialist].test(m)) : models
}

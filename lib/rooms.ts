// Salas (doc 12 §33): tipos, esquema de validação e tradução de erro do banco.
// Módulo puro (sem servidor): serve ao servidor (ações, páginas), à tela e aos testes.
// As mensagens de erro são CHAVES de messages/*.json › rooms.errors.*.
import { z } from 'zod'
import { AGENDA_COLOR_KEYS, type AgendaColorKey } from '@/lib/agenda/colors'

/** Ícones de sala; cada valor tem o seu ícone do lucide em components/settings/rooms. */
export const ROOM_ICONS = [
  'default',
  'therapy',
  'pilates',
  'assessment',
  'recovery',
  'equipment',
  'hydro',
  'home_care',
  'massage',
  'consult',
  'kids',
  'mind',
  'bones',
  'eye',
  'dental',
  'lab',
  'video',
  'group',
  'office',
  'beauty',
] as const
export type RoomIcon = (typeof ROOM_ICONS)[number]

export const ROOM_NAME_MAX = 60
export const ROOM_DESCRIPTION_MAX = 200
export const ROOM_CAPACITY_MAX = 99
/** Atalhos de capacidade do painel (doc 12 §33). */
export const CAPACITY_SHORTCUTS = [1, 2, 4, 6, 10] as const

/** Linha de public.rooms. */
export type Room = {
  id: string
  organization_id: string
  name: string
  /** Nulo = sem limite. */
  capacity: number | null
  description: string | null
  icon: RoomIcon
  color: AgendaColorKey
  archived_at: string | null
  created_at: string
}

export const roomSchema = z.object({
  name: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().min(1, 'required').max(ROOM_NAME_MAX, 'tooLong')),
  capacity: z
    .number('invalidCapacity')
    .int('invalidCapacity')
    .min(1, 'invalidCapacity')
    .max(ROOM_CAPACITY_MAX, 'invalidCapacity')
    .nullable(),
  description: z
    .string()
    .nullable()
    .transform((s) => (s === null || s.trim() === '' ? null : s.trim()))
    .pipe(z.string().max(ROOM_DESCRIPTION_MAX, 'tooLong').nullable()),
  icon: z.enum(ROOM_ICONS, 'invalidValue'),
  color: z.enum(AGENDA_COLOR_KEYS, 'invalidValue'),
})

/**
 * Lê o formulário do painel. "Sem limite" ignora o número; "Definir limite" lê o número e,
 * se não for inteiro, devolve NaN para o esquema recusar (nunca vira "sem limite" em silêncio).
 */
export function parseRoomForm(form: FormData): unknown {
  const text = (k: string) => {
    const v = form.get(k)
    return typeof v === 'string' ? v : ''
  }
  const limited = text('capacity_mode') === 'limited'
  const rawCap = text('capacity').trim()
  return {
    name: text('name'),
    capacity: limited ? (/^-?\d+$/.test(rawCap) ? Number(rawCap) : Number.NaN) : null,
    description: text('description'),
    icon: text('icon') || 'default',
    color: text('color') || 'petrol',
  }
}

export type RoomFormState = {
  ok: boolean
  /** Chave de rooms.errors.* (erro geral do formulário). */
  error: string | null
  /** Nome do campo -> chave de rooms.errors.*. */
  fieldErrors: Record<string, string>
}

export const INITIAL_ROOM_STATE: RoomFormState = { ok: false, error: null, fieldErrors: {} }

/** Erro do Postgres/PostgREST -> chave de rooms.errors.*; desconhecido vira 'generic'. */
export function mapRoomDbError(error: { code?: string | null }): string {
  switch (error.code) {
    case '23505':
      return 'nameTaken'
    case '42501':
      return 'forbidden'
    case '23514':
      return 'invalidValue'
    default:
      return 'generic'
  }
}

export function capacityLabelParts(
  capacity: number | null,
): { kind: 'unlimited' } | { kind: 'limited'; count: number } {
  return capacity === null ? { kind: 'unlimited' } : { kind: 'limited', count: capacity }
}

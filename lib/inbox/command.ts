// Quem cuida da conversa: a regra mora aqui e cabeçalho, lista e releitura só a consomem (porte de
// lib/inbox/comando-da-conversa.ts do Deskcomm). Mesma ordem de travas do motor (checkEligibility).
import { addDaysISO } from '@/lib/agenda/view'
import { formatInstant, todayIn } from '@/lib/dates'

export type CommandFacts = {
  status: string
  assignee_id: string | null
  ai_paused_until: string | null
  ai_paused_indefinitely: boolean
  handoff_at: string | null
  /** Contato interno (equipe, fornecedor): a IA nunca responde. */
  is_internal?: boolean
}

export type Command = {
  who: 'person' | 'waiting' | 'ai' | 'closed' | 'internal'
  aiActive: boolean
  /** Só quando o prazo é a única trava: "IA pausada até HH:MM". */
  pausedUntil: string | null
  /** Há trava para devolver (vale também em conversa encerrada). */
  canResume: boolean
  canPauseTimed: boolean
  canPauseUntilReturn: boolean
  /** Devolver também solta o responsável. */
  resumeReleases: boolean
}

/** Mesmo instante escrito de jeitos diferentes (banco e canal) não é mudança. */
export const sameInstant = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? null) === (b ?? null) || (!!a && !!b && Date.parse(a) === Date.parse(b))

/** Prazo ilegível conta como calada: falha fechada. */
export function isAhead(until: string | null, now: Date): boolean {
  if (!until) return false
  const ms = Date.parse(until)
  return Number.isNaN(ms) || ms > now.getTime()
}

export function conversationCommand(row: CommandFacts, now: Date): Command {
  const assigned = row.assignee_id !== null
  const timed = isAhead(row.ai_paused_until, now)
  const locked = assigned || row.ai_paused_indefinitely || timed || !!row.handoff_at
  const open = row.status !== 'closed'
  const internal = row.is_internal === true
  const aiActive = open && !locked && !internal
  return {
    who: assigned ? 'person' : !open ? 'closed' : internal ? 'internal' : locked ? 'waiting' : 'ai',
    aiActive,
    pausedUntil:
      timed && !assigned && !row.ai_paused_indefinitely && !row.handoff_at && !internal
        ? row.ai_paused_until
        : null,
    // Contato interno: pausar e devolver não fazem sentido (a IA já não responde).
    canResume: locked && !internal,
    canPauseTimed: aiActive,
    canPauseUntilReturn: open && !row.ai_paused_indefinitely && !internal,
    resumeReleases: assigned,
  }
}

/** "14:30", "amanhã, 00:15" ou a data, no fuso da clínica. */
export function pauseEndLabel(
  until: string,
  now: Date,
  locale: string,
  timezone: string,
  tomorrow: (time: string) => string,
): string {
  const at = new Date(until)
  // Ilegível: sem hora para mostrar.
  if (Number.isNaN(at.getTime())) return '?'
  const day = todayIn(timezone, at)
  const today = todayIn(timezone, now)
  if (day === today) return formatInstant(at, locale, timezone, 'time')
  if (day === addDaysISO(today, 1)) return tomorrow(formatInstant(at, locale, timezone, 'time'))
  return formatInstant(at, locale, timezone, 'dayMonthTime')
}

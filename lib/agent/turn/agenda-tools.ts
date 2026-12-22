// Agenda e paciente na IA (2.11b-A, PR B): horários livres, identificação por nome + nascimento e as
// leituras do paciente já identificado. Só leem (a única escrita é a fixação do paciente, no banco). A
// clínica e a conversa vêm da linha do job (deps), nunca de argumento; id de pessoa não sobe ao modelo.
import { tool, type ToolSet } from '@/lib/ai/turn-tool'
import { z } from 'zod'
import {
  DEFAULT_DAYS,
  DEFAULT_SLOTS,
  freeSlots,
  MAX_DAYS,
  MAX_SLOTS,
  partOf,
} from '@/lib/agenda/free-slots'
import { groupSummary } from '@/lib/agenda/groups'
import { localParts } from '@/lib/agenda/range'
import { toSlotContext } from '@/lib/agenda/slot-context-map'
import { toUtc } from '@/lib/agenda/time'
import { formatCivilDate, formatInstant, todayIn } from '@/lib/dates'
import { formatMoney, type Currency } from '@/lib/money'
import type { AgentCandidate, AgentService, PatientAppointment, TurnDeps } from './contract'
import type { Run } from './tools'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const NOTICE_MIN = 120
const IDENTITY_NOTE =
  'Para ver dados do paciente, peça o nome completo e a data de nascimento dele e chame `set_subject_patient`.'
const refuse = (code: string, message?: string) => ({
  ok: false as const,
  error: { code, ...(message ? { message } : {}) },
})

const FIND_DESCRIPTION =
  'Horários livres de um serviço. CHAME `list_services` ANTES: o `serviceId` só vale se veio de lá. ' +
  'Copie `startsAt` sem reescrever e mostre ao paciente o `label`. Lista cortada (`sobraram` > 0) não ' +
  'é agenda cheia: ofereça alguns e pergunte a preferência (dia, manhã ou tarde). Lista vazia: não ' +
  'invente horário nem diga que está lotado; diga que a equipe confirma. Marcar é com a equipe.'
const IDENTIFY_DESCRIPTION =
  'Identifica o paciente da conversa pelo nome completo e pela data de nascimento (AAAA-MM-DD). Só ' +
  'depois disso os dados dele podem ser lidos. Se não confirmar, não diga qual dado errou; depois de ' +
  'três tentativas a conversa passa a uma pessoa da equipe.'

// Mês ou dia impossível dá Invalid Date (toISOString lançaria): é data falsa, não erro.
const realDay = (day: string) => {
  const at = new Date(`${day}T00:00:00Z`)
  return DAY.test(day) && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day)
}

export function agendaTools(input: {
  deps: TurnDeps
  jobId: number
  agent: AgentCandidate
  locale: string
  run: Run
  /** Os instantes devolvidos ao modelo: a trava de horário só deixa citar o que a agenda mostrou. */
  onSeen: (seen: { livres?: string[]; doContato?: string[] }) => void
  /** Passa a conversa a uma pessoa (a identificação falhou 3 vezes). */
  onHandoff: (code: string) => void
}): ToolSet {
  const { deps, jobId, run } = input
  const ids = input.agent.config.tool_ids
  const tools: ToolSet = {}
  let identityFailures = 0
  const locale = input.locale === 'pt-PT' ? 'pt-PT' : 'pt-BR'

  const when = (iso: string, tz: string) =>
    formatInstant(new Date(iso), locale, tz, 'weekdayDayMonthTime')
  const appointment = (a: PatientAppointment, tz: string) => ({
    when: when(a.startsAt, tz),
    service: a.service,
    ...(a.professional ? { professional: a.professional } : {}),
    status: statusLabel(a.status, locale),
    ...(a.room ? { room: a.room } : {}),
  })

  if (ids.includes('find_free_slots')) {
    tools.find_free_slots = tool({
      description: FIND_DESCRIPTION,
      inputSchema: z.object({
        serviceId: z.string(),
        professionalId: z.string().optional(),
        day: z.string().optional(),
        from: z.string().optional(),
        days: z.number().int().min(1).max(MAX_DAYS).optional(),
        partOfDay: z.enum(['morning', 'afternoon', 'evening']).optional(),
        max: z.number().int().min(1).max(MAX_SLOTS).optional(),
      }),
      execute: (args) =>
        run('find_free_slots', async () => {
          const unavailable = () =>
            refuse(
              'slot_unavailable',
              'Não foi possível consultar a agenda agora. Diga que a equipe confirma os horários.',
            )
          try {
            const service = (await deps.services(jobId)).find((s) => s.id === args.serviceId)
            if (!service) return refuse('service_not_found')
            const who = pickProfessionals(service, args.professionalId)
            if (!who) return refuse('professional_not_found')
            const info = await deps.clinicInfo(jobId)
            const now = deps.now()
            const today = todayIn(info.timezone, now)
            const asked = args.from ?? args.day
            if (asked !== undefined && !realDay(asked)) return refuse('invalid_day')
            const fromDay = asked && asked > today ? asked : today
            const days = args.day && !args.from ? 1 : (args.days ?? DEFAULT_DAYS)
            const max = args.max ?? DEFAULT_SLOTS
            const from = toUtc(fromDay, '00:00', info.timezone)
            const to = new Date(from.getTime() + days * 86_400_000)
            const names = new Map(who.map((p) => [p.id, p.name]))

            if (service.isGroupClass) {
              const sessions = await deps.groupSessions(jobId, service.id, from, to)
              const earliest = now.getTime() + NOTICE_MIN * 60_000
              const open = sessions
                .map((s) => ({ ...s, at: new Date(s.startsAt) }))
                .filter((s) => {
                  const minutes = localParts(s.at, info.timezone).minutes
                  return (
                    s.at.getTime() >= earliest &&
                    s.at < to &&
                    !groupSummary(
                      Array.from({ length: s.enrolled }, () => ({ status: 'scheduled' as const })),
                      s.capacity,
                    ).full &&
                    (!args.partOfDay || partOf(minutes) === args.partOfDay)
                  )
                })
                .sort((a, b) => a.at.getTime() - b.at.getTime())
              const shown = open.slice(0, max)
              input.onSeen({ livres: shown.map((s) => s.startsAt) })
              return {
                ok: true,
                groupClass: true,
                slots: shown.map((s) => ({
                  startsAt: s.startsAt,
                  label: when(s.startsAt, info.timezone),
                  ...(s.professionalId && names.get(s.professionalId)
                    ? { professional: names.get(s.professionalId) }
                    : {}),
                  ...(s.capacity !== null ? { spotsLeft: s.capacity - s.enrolled } : {}),
                })),
                total: open.length,
                sobraram: open.length - shown.length,
                note: shown.length ? undefined : EMPTY_NOTE,
              }
            }

            const raw = await deps.slotContext(
              jobId,
              service.id,
              who.map((p) => p.id),
              from,
              to,
            )
            if (!raw) return refuse('service_not_found')
            const years = [from, to].map((d) => Number(todayIn(info.timezone, d).slice(0, 4)))
            const ctx = toSlotContext(raw, years, true)
            const found = freeSlots(
              {
                serviceId: service.id,
                durationMin: service.durationMinutes,
                professionalIds: who.map((p) => p.id),
                fromDay,
                days,
                partOfDay: args.partOfDay,
                max,
                now,
                locale,
                noticeMin: NOTICE_MIN,
              },
              ctx,
            )
            input.onSeen({ livres: found.slots.map((s) => s.startsAt) })
            return {
              ok: true,
              slots: found.slots.map((s) => ({
                startsAt: s.startsAt,
                label: s.label,
                professional: names.get(s.professionalId),
              })),
              total: found.total,
              sobraram: found.sobraram,
              ...(found.slots.length === 0 ? { note: EMPTY_NOTE } : {}),
              ...(found.sobraram > 0
                ? { note: 'A lista foi cortada: há mais horários. Não é agenda cheia.' }
                : {}),
            }
          } catch {
            return unavailable()
          }
        }),
    })
  }

  if (ids.includes('set_subject_patient')) {
    tools.set_subject_patient = tool({
      description: IDENTIFY_DESCRIPTION,
      inputSchema: z.object({ fullName: z.string(), birthDate: z.string() }),
      execute: ({ fullName, birthDate }) =>
        run('set_subject_patient', async () => {
          const name = String(fullName ?? '').trim()
          // Formato errado é erro de quem escreve: não conta como tentativa de identificação.
          if (!name || !realDay(String(birthDate ?? ''))) return refuse('invalid_input')
          const result = await deps.setSubjectPatient(jobId, name, birthDate, identityFailures)
          if (result === 'set') return { ok: true }
          identityFailures += 1
          if (result === 'too_many_attempts') {
            // A recusa com o código 'too_many_attempts' sai sempre (é ela que o banco conta nos turnos
            // seguintes); a passagem só se marca quando o banco a registrou.
            try {
              await deps.requestHandoff(jobId, 'identity_attempts')
              input.onHandoff('identity_attempts')
            } catch {
              console.warn('passagem por identificação não registrada', { jobId })
            }
          }
          return refuse(
            result,
            'Não foi possível confirmar. Não diga qual dado não bateu nem quem consta no cadastro.',
          )
        }),
    })
  }

  const needsPatient = { note: IDENTITY_NOTE }
  if (ids.includes('my_appointments')) {
    tools.my_appointments = tool({
      description:
        'Os atendimentos marcados do paciente já identificado e os dos últimos 30 dias. ' +
        'Sem identificação, recusa: peça nome e nascimento.',
      inputSchema: z.object({}),
      execute: () =>
        run('my_appointments', async () => {
          const [read, info] = await Promise.all([
            deps.patientAppointments(jobId),
            deps.clinicInfo(jobId),
          ])
          if ('error' in read) return { ...refuse('not_identified'), ...needsPatient }
          input.onSeen({
            doContato: [...read.upcoming, ...read.recent].map((a) => a.startsAt),
          })
          return {
            ok: true,
            patient: read.patient.firstName,
            upcoming: read.upcoming.map((a) => appointment(a, info.timezone)),
            recent: read.recent.map((a) => appointment(a, info.timezone)),
          }
        }),
    })
  }

  if (ids.includes('package_balance')) {
    tools.package_balance = tool({
      description:
        'As sessões que restam nos pacotes do paciente já identificado. Sem identificação, recusa.',
      inputSchema: z.object({}),
      execute: () =>
        run('package_balance', async () => {
          const read = await deps.packageBalance(jobId)
          if ('error' in read) return { ...refuse('not_identified'), ...needsPatient }
          return {
            ok: true,
            packages: read.packages.map((p) => ({
              service: p.service,
              remaining: p.remaining,
              of: p.quantity,
              ...(p.validUntil
                ? { validUntil: formatCivilDate(p.validUntil.slice(0, 10), locale, 'dayMonthYear') }
                : {}),
            })),
          }
        }),
    })
  }

  if (ids.includes('open_balance')) {
    tools.open_balance = tool({
      description:
        'O valor em aberto do paciente já identificado: total e quantas cobranças, sem a lista. ' +
        'Sem identificação, recusa.',
      inputSchema: z.object({}),
      execute: () =>
        run('open_balance', async () => {
          const read = await deps.openBalance(jobId)
          if ('error' in read) return { ...refuse('not_identified'), ...needsPatient }
          return {
            ok: true,
            total: formatMoney(read.totalCents, read.currency as Currency, locale),
            count: read.count,
            overdueCount: read.overdueCount,
          }
        }),
    })
  }
  return tools
}

/** O estado como o paciente o entende (o código interno não sobe ao modelo). */
const STATUS: Record<string, [string, string]> = {
  scheduled: ['agendado', 'agendado'],
  pending_payment: ['aguardando pagamento', 'a aguardar pagamento'],
  done: ['realizado', 'realizado'],
  cancelled: ['cancelado', 'desmarcado'],
  no_show: ['faltou', 'faltou'],
}
const statusLabel = (status: string, locale: string) =>
  STATUS[status]?.[locale === 'pt-PT' ? 1 : 0] ?? 'a confirmar com a equipe'

const EMPTY_NOTE =
  'Nenhum horário livre nesta janela. Não invente horário nem diga que está lotado: diga que a equipe confirma.'

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()

/** Quem atende o serviço; `wanted` (id ou nome, como na lista) estreita para uma pessoa. Nulo = não achou. */
function pickProfessionals(service: AgentService, wanted?: string) {
  if (!wanted) return service.professionals
  const key = plain(wanted)
  const found = service.professionals.filter((p) => p.id === wanted || plain(p.name) === key)
  return found.length ? found : null
}

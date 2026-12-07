'use client'
// "Quando e onde" (doc 12 §15b): profissional, data, início, duração (−5/+5 e atalhos, com a hora
// em que termina) e a sala, com a ocupação dela no horário escolhido.
import { Minus, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { RoomUse } from '@/lib/agenda/actions'
import { DURATION_MAX, DURATION_MIN } from '@/lib/agenda/schema'
import type { SalePerson } from '@/lib/sales/read'

export const DURATION_SHORTCUTS = [15, 30, 45, 60, 90] as const

const clamp = (n: number) => Math.min(DURATION_MAX, Math.max(DURATION_MIN, n))

export function WhenSection({
  professionals,
  professionalId,
  onProfessional,
  date,
  onDate,
  time,
  onTime,
  duration,
  onDuration,
  endsAt,
  rooms,
  roomId,
  onRoom,
  occupancy,
  errors,
  professionalHint,
  professionalLocked = false,
}: {
  professionals: SalePerson[]
  professionalId: string
  onProfessional: (id: string) => void
  date: string
  onDate: (date: string) => void
  time: string
  onTime: (time: string) => void
  /** Como digitada; vazia até escolher o serviço. */
  duration: string
  onDuration: (duration: string) => void
  /** 'HH:MM' do fim, quando há início e duração. */
  endsAt: string | null
  rooms: SalePerson[]
  roomId: string
  onRoom: (id: string) => void
  /** Ocupação de cada sala no horário; nula enquanto não se sabe. */
  occupancy: RoomUse[] | null
  errors: Partial<Record<'professional' | 'date' | 'time' | 'duration', string>>
  /** Dica abaixo do profissional (ex.: "Pacote com Ana Costa", 1.10d). */
  professionalHint?: string
  /** Pacote preso: o profissional vem fixo. */
  professionalLocked?: boolean
}) {
  const t = useTranslations('agenda.schedule.when')
  const id = useId()
  const minutes = Number(duration) || 0
  const roomLabel = (room: SalePerson) => {
    const use = occupancy?.find((r) => r.roomId === room.id)
    if (!use) return room.name
    return use.capacity === null
      ? t('roomUnlimited', { name: room.name, used: use.used })
      : t('roomUse', { name: room.name, used: use.used, capacity: use.capacity })
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <h3 id={`${id}-title`} className="font-bold text-ink">
        {t('title')}
      </h3>
      <Field>
        <FieldLabel htmlFor={`${id}-professional`}>{t('professional')}</FieldLabel>
        <NativeSelect
          id={`${id}-professional`}
          name="professional_id"
          value={professionalId}
          aria-invalid={errors.professional ? true : undefined}
          disabled={professionalLocked}
          onChange={(e) => onProfessional(e.target.value)}
        >
          <NativeSelectOption value="">{t('chooseProfessional')}</NativeSelectOption>
          {professionals.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {professionalLocked ? (
          <input type="hidden" name="professional_id" value={professionalId} />
        ) : null}
        {professionals.length === 0 ? (
          <FieldDescription>{t('noProfessionals')}</FieldDescription>
        ) : null}
        {professionalHint ? <FieldDescription>{professionalHint}</FieldDescription> : null}
        {errors.professional ? <FieldError>{errors.professional}</FieldError> : null}
      </Field>
      <div className="grid grid-cols-2 gap-3 max-tab:grid-cols-1">
        <Field>
          <FieldLabel htmlFor={`${id}-date`}>{t('date')}</FieldLabel>
          <Input
            id={`${id}-date`}
            name="date"
            type="date"
            value={date}
            aria-invalid={errors.date ? true : undefined}
            onChange={(e) => onDate(e.target.value)}
          />
          {errors.date ? <FieldError>{errors.date}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-time`}>{t('start')}</FieldLabel>
          <Input
            id={`${id}-time`}
            name="time"
            type="time"
            value={time}
            aria-invalid={errors.time ? true : undefined}
            onChange={(e) => onTime(e.target.value)}
          />
          {errors.time ? <FieldError>{errors.time}</FieldError> : null}
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={`${id}-duration`}>{t('duration')}</FieldLabel>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('minus')}
            disabled={minutes <= DURATION_MIN}
            onClick={() => onDuration(String(clamp(minutes - 5)))}
          >
            <Minus aria-hidden="true" />
          </Button>
          <Input
            id={`${id}-duration`}
            name="duration_min"
            type="number"
            inputMode="numeric"
            min={DURATION_MIN}
            max={DURATION_MAX}
            value={duration}
            className="w-20 text-center"
            aria-invalid={errors.duration ? true : undefined}
            onChange={(e) => onDuration(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('plus')}
            disabled={minutes >= DURATION_MAX}
            onClick={() => onDuration(String(clamp(minutes + 5)))}
          >
            <Plus aria-hidden="true" />
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DURATION_SHORTCUTS.map((n) => (
            <Button
              key={n}
              type="button"
              variant={n === minutes ? 'default' : 'outline'}
              size="sm"
              aria-pressed={n === minutes}
              onClick={() => onDuration(String(n))}
            >
              {n}
            </Button>
          ))}
        </div>
        {endsAt ? <FieldDescription>{t('ends', { time: endsAt })}</FieldDescription> : null}
        {errors.duration ? <FieldError>{errors.duration}</FieldError> : null}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-room`}>{t('room')}</FieldLabel>
        <NativeSelect
          id={`${id}-room`}
          name="room_id"
          value={roomId}
          onChange={(e) => onRoom(e.target.value)}
        >
          <NativeSelectOption value="">{t('noRoom')}</NativeSelectOption>
          {rooms.map((r) => (
            <NativeSelectOption key={r.id} value={r.id}>
              {roomLabel(r)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
    </section>
  )
}

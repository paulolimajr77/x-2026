'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import {
  CAPACITY_SHORTCUTS,
  INITIAL_ROOM_STATE,
  ROOM_CAPACITY_MAX,
  ROOM_DESCRIPTION_MAX,
  ROOM_ICONS,
  ROOM_NAME_MAX,
  type Room,
  type RoomFormState,
} from '@/lib/rooms'
import { ROOM_ICON_COMPONENTS } from './room-icons'

type RoomAction = (prev: RoomFormState, form: FormData) => Promise<RoomFormState>

const inputClass =
  'mt-1 w-full rounded-md border bg-card px-3 py-2 text-sm text-ink aria-[invalid=true]:border-destructive'

/**
 * Painel "Nova sala" / "Editar sala". O formulário só monta com o painel aberto, então cada
 * abertura começa do estado da sala (ou vazio). Salvou: o painel fecha e a página se atualiza.
 */
export function RoomPanel({
  room,
  action,
  onClose,
}: {
  room: Room | null
  action: RoomAction
  onClose: () => void
}) {
  const t = useTranslations('rooms')
  const formId = useId()
  const [limited, setLimited] = useState(room ? room.capacity !== null : false)
  const [capacity, setCapacity] = useState<number>(room?.capacity ?? 4)
  const [icon, setIcon] = useState(room?.icon ?? 'default')
  const [state, formAction, pending] = useActionState<RoomFormState, FormData>(
    async (prev, form) => {
      const result = await action(prev, form)
      if (result.ok) onClose()
      return result
    },
    INITIAL_ROOM_STATE,
  )

  const fieldError = (name: string) => {
    const code = state.fieldErrors[name]
    if (!code) return null
    return t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  }
  const nameError = fieldError('name')
  const capacityError = fieldError('capacity')
  const clamp = (n: number) => Math.min(ROOM_CAPACITY_MAX, Math.max(1, Math.trunc(n) || 1))

  return (
    <SidePanel
      open
      onClose={onClose}
      title={room ? t('panel.editTitle') : t('panel.newTitle')}
      actionLabel={pending ? t('saving') : t('save')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form id={formId} action={formAction} noValidate className="flex flex-col gap-5">
        <div>
          <label htmlFor={`${formId}-name`} className="text-sm font-medium text-ink">
            {t('fields.name')}
          </label>
          <input
            id={`${formId}-name`}
            name="name"
            type="text"
            required
            maxLength={ROOM_NAME_MAX}
            defaultValue={room?.name ?? ''}
            placeholder={t('fields.namePlaceholder')}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${formId}-name-error` : undefined}
            className={inputClass}
          />
          {nameError ? (
            <p id={`${formId}-name-error`} role="alert" className="mt-1 text-xs text-destructive">
              {nameError}
            </p>
          ) : null}
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-ink">{t('fields.capacity')}</legend>
          <input type="hidden" name="capacity_mode" value={limited ? 'limited' : 'unlimited'} />
          <div className="mt-2 inline-flex rounded-md border p-0.5" role="group">
            {[false, true].map((isLimited) => (
              <button
                key={String(isLimited)}
                type="button"
                aria-pressed={limited === isLimited}
                data-testid={isLimited ? 'capacity-limited' : 'capacity-unlimited'}
                onClick={() => setLimited(isLimited)}
                className={`rounded px-3 py-1 text-sm ${
                  limited === isLimited ? 'bg-brand text-primary-foreground' : 'text-ink'
                }`}
              >
                {isLimited ? t('capacity.limited') : t('capacity.unlimited')}
              </button>
            ))}
          </div>
          {limited ? (
            <div className="mt-3 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label={t('capacity.decrease')}
                  onClick={() => setCapacity((c) => clamp(c - 1))}
                  className="size-9 rounded-md border text-lg"
                >
                  −
                </button>
                <input
                  name="capacity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={ROOM_CAPACITY_MAX}
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value === '' ? 0 : Number(e.target.value))}
                  aria-label={t('capacity.value')}
                  aria-invalid={capacityError ? true : undefined}
                  className="w-20 rounded-md border bg-card px-3 py-2 text-center text-sm text-ink aria-[invalid=true]:border-destructive"
                />
                <button
                  type="button"
                  aria-label={t('capacity.increase')}
                  onClick={() => setCapacity((c) => clamp(c + 1))}
                  className="size-9 rounded-md border text-lg"
                >
                  +
                </button>
              </div>
              <div className="flex flex-wrap gap-1" aria-label={t('capacity.shortcuts')}>
                {CAPACITY_SHORTCUTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCapacity(n)}
                    className={`rounded-full border px-3 py-1 text-xs ${
                      capacity === n ? 'border-brand text-brand' : 'text-ink'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {t('capacity.limitedHint', { count: capacity })}
              </p>
              {capacityError ? (
                <p role="alert" className="text-xs text-destructive">
                  {capacityError}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">{t('capacity.unlimitedHint')}</p>
          )}
        </fieldset>

        <div>
          <label htmlFor={`${formId}-desc`} className="text-sm font-medium text-ink">
            {t('fields.description')}
          </label>
          <textarea
            id={`${formId}-desc`}
            name="description"
            rows={3}
            maxLength={ROOM_DESCRIPTION_MAX}
            defaultValue={room?.description ?? ''}
            placeholder={t('fields.descriptionPlaceholder')}
            className={inputClass}
          />
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-ink">{t('fields.icon')}</legend>
          <input type="hidden" name="icon" value={icon} />
          <div className="mt-2 grid grid-cols-4 gap-2">
            {ROOM_ICONS.map((key) => {
              const Icon = ROOM_ICON_COMPONENTS[key]
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={icon === key}
                  data-testid={`icon-${key}`}
                  onClick={() => setIcon(key)}
                  className={`flex flex-col items-center gap-1 rounded-md border p-2 text-xs ${
                    icon === key ? 'border-brand text-brand' : 'text-ink'
                  }`}
                >
                  <Icon aria-hidden="true" className="size-5" />
                  {t(`icons.${key}`)}
                </button>
              )
            })}
          </div>
        </fieldset>

        {state.error ? (
          <p role="alert" className="text-sm text-destructive">
            {t.has(`errors.${state.error}` as never)
              ? t(`errors.${state.error}` as never)
              : t('errors.generic')}
          </p>
        ) : null}
      </form>
    </SidePanel>
  )
}

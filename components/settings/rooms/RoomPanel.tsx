'use client'
import { Minus, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { AgendaColorPicker } from '@/components/account/AgendaColorPicker'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import type { AgendaColorKey } from '@/lib/agenda/colors'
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
  const [color, setColor] = useState<AgendaColorKey>(room?.color ?? 'petrol')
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
      <form
        id={formId}
        action={formAction}
        onSubmit={keepValues(formAction)}
        noValidate
        className="flex flex-col gap-5"
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-name`}>{t('fields.name')}</Label>
          <Input
            id={`${formId}-name`}
            name="name"
            type="text"
            required
            maxLength={ROOM_NAME_MAX}
            defaultValue={room?.name ?? ''}
            placeholder={t('fields.namePlaceholder')}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${formId}-name-error` : undefined}
          />
          {nameError ? (
            <p id={`${formId}-name-error`} role="alert" className="text-xs text-destructive">
              {nameError}
            </p>
          ) : null}
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-ink">{t('fields.capacity')}</legend>
          <input type="hidden" name="capacity_mode" value={limited ? 'limited' : 'unlimited'} />
          <div className="mt-2 flex flex-wrap gap-2" role="group">
            {[false, true].map((isLimited) => (
              <Toggle
                key={String(isLimited)}
                variant="choice"
                pressed={limited === isLimited}
                data-testid={isLimited ? 'capacity-limited' : 'capacity-unlimited'}
                onPressedChange={() => setLimited(isLimited)}
              >
                {isLimited ? t('capacity.limited') : t('capacity.unlimited')}
              </Toggle>
            ))}
          </div>
          {limited ? (
            <div className="mt-3 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('capacity.decrease')}
                  onClick={() => setCapacity((c) => clamp(c - 1))}
                >
                  <Minus aria-hidden="true" />
                </Button>
                <Input
                  name="capacity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={ROOM_CAPACITY_MAX}
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value === '' ? 0 : Number(e.target.value))}
                  aria-label={t('capacity.value')}
                  aria-invalid={capacityError ? true : undefined}
                  className="w-20 text-center"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('capacity.increase')}
                  onClick={() => setCapacity((c) => clamp(c + 1))}
                >
                  <Plus aria-hidden="true" />
                </Button>
              </div>
              <div className="flex flex-wrap gap-2" aria-label={t('capacity.shortcuts')}>
                {CAPACITY_SHORTCUTS.map((n) => (
                  <Button
                    key={n}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCapacity(n)}
                    className={`min-w-11 rounded-full ${
                      capacity === n ? 'border-brand bg-primary-soft text-primary-ink' : ''
                    }`}
                  >
                    {n}
                  </Button>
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

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-desc`}>{t('fields.description')}</Label>
          <Textarea
            id={`${formId}-desc`}
            name="description"
            rows={3}
            maxLength={ROOM_DESCRIPTION_MAX}
            defaultValue={room?.description ?? ''}
            placeholder={t('fields.descriptionPlaceholder')}
          />
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-ink">{t('fields.icon')}</legend>
          <input type="hidden" name="icon" value={icon} />
          <div className="mt-2 grid grid-cols-5 gap-2 desk:grid-cols-7">
            {ROOM_ICONS.map((key) => {
              const Icon = ROOM_ICON_COMPONENTS[key]
              return (
                <Toggle
                  key={key}
                  variant="choice"
                  pressed={icon === key}
                  data-testid={`icon-${key}`}
                  onPressedChange={() => setIcon(key)}
                  aria-label={t(`icons.${key}`)}
                  className="px-0"
                >
                  <Icon aria-hidden="true" className="size-5" />
                </Toggle>
              )
            })}
          </div>
        </fieldset>

        <AgendaColorPicker
          value={color}
          onChange={setColor}
          usedByOthers={[]}
          label={t('fields.color')}
          showHint={false}
          name="color"
        />

        {state.error ? (
          <Alert variant="danger">
            {t.has(`errors.${state.error}` as never)
              ? t(`errors.${state.error}` as never)
              : t('errors.generic')}
          </Alert>
        ) : null}
      </form>
    </SidePanel>
  )
}

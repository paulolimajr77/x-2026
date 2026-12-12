'use client'
import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useRef, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import {
  isLoosening,
  PROTECTION_DEFAULTS,
  PROTECTION_PROFILES,
  type Protection,
} from '@/lib/channels/pacing'
import { saveChannelProtection } from '@/lib/channels/protection-actions'

const HOURS = ['replyFrom', 'replyTo', 'initiateFrom', 'initiateTo'] as const
// [chave, mínimo, máximo, passo]: os mesmos limites do protectionSchema.
const PACE = [
  ['dailyCap', 1, 1000, 1],
  ['maxPerHour', 1, 1000, 1],
  ['minGapSeconds', 0.5, 60, 'any'],
  ['jitterSeconds', 0, 30, 'any'],
] as const
const REPEAT = [
  ['repeatWindow', 5, 100, 1],
  ['repeatSimilarity', 0.5, 1, 'any'],
  ['repeatCopies', 1, 10, 1],
] as const
const DELAY = [
  ['delayReadMs', 0, 10000, 1],
  ['delayPerCharMs', 0, 200, 1],
  ['delayMinMs', 0, 15000, 1],
  ['delayMaxMs', 1200, 30000, 1],
] as const
const NUMBERS = [...PACE, ...REPEAT, ...DELAY]
const DAYS = [1, 2, 3, 4, 5, 6] as const
const PROFILES = ['careful', 'normal', 'fast'] as const

type NumberKey = (typeof NUMBERS)[number][0]
type TextKey = NumberKey | (typeof HOURS)[number] | 'numberStartedOn' | 'timezone'
/** Campos como estão na tela; texto vazio = padrão. */
type Draft = Record<TextKey, string> & {
  warmedUp: boolean
  sundays: boolean
  initiateDays: number[]
}

const TEXT_KEYS: TextKey[] = [...HOURS, ...NUMBERS.map((n) => n[0]), 'numberStartedOn', 'timezone']

function toDraft(stored: Partial<Protection>): Draft {
  const text = Object.fromEntries(TEXT_KEYS.map((k) => [k, String(stored[k] ?? '')])) as Record<
    TextKey,
    string
  > // fromEntries perde as chaves no tipo; TEXT_KEYS tem todas.
  return {
    ...text,
    warmedUp: stored.warmedUp ?? false,
    sundays: stored.sundays ?? false,
    initiateDays: stored.initiateDays ?? PROTECTION_DEFAULTS.initiateDays,
  }
}

/** Só o que difere de "campo vazio" vira chave gravada. */
function toStored(draft: Draft): Partial<Protection> {
  const out: Partial<Protection> = {}
  for (const key of [...HOURS, ...NUMBERS.map((n) => n[0])]) {
    if (draft[key] !== '') out[key] = Number(draft[key])
  }
  if (draft.numberStartedOn) out.numberStartedOn = draft.numberStartedOn
  if (draft.timezone.trim()) out.timezone = draft.timezone.trim()
  if (draft.warmedUp) out.warmedUp = true
  if (draft.sundays) out.sundays = true
  if (draft.initiateDays.join() !== PROTECTION_DEFAULTS.initiateDays.join()) {
    out.initiateDays = draft.initiateDays
  }
  return out
}

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-xl border p-3.5">
      <legend className="px-1 font-bold">{title}</legend>
      {children}
    </fieldset>
  )
}

export function ProtectionPanel({
  channelId,
  channelName,
  stored,
  today,
  timezone,
  onClose,
}: {
  channelId: string
  channelName: string
  stored: Partial<Protection>
  today: string
  timezone: string
  onClose: () => void
}) {
  const t = useTranslations('whatsappChannels.protection')
  const tErrors = useTranslations('whatsappChannels.errors')
  const tSave = useTranslations('whatsappChannels')
  const tc = useTranslations('confirmations')
  const clinic = useRenderedClinic()
  const id = useId()
  const details = useRef<HTMLDetailsElement>(null)
  const [draft, setDraft] = useState(() => toDraft(stored))
  const [profile, setProfile] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [confirmReset, setConfirmReset] = useState(false)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setProfile('')
    setDraft((d) => ({ ...d, [key]: value }))
  }

  const choose = (name: string) => {
    const key = PROFILES.find((p) => p === name)
    if (!key) return
    const values = PROTECTION_PROFILES[key]
    setProfile(key)
    setDraft((d) => ({
      ...d,
      ...Object.fromEntries(NUMBERS.map(([k]) => [k, String(values[k])])),
      warmedUp: values.warmedUp ?? false,
    }))
  }

  const save = (protection: Partial<Protection>) => {
    setError(null)
    startTransition(async () => {
      const result = await saveChannelProtection(clinic, channelId, protection)
      if (result.ok) onClose()
      else setError(result.error ?? 'generic')
    })
  }

  /** Rótulo, controle, "o que é" e o padrão. */
  const field = (key: keyof Draft, fallback: string, control: React.ReactNode) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`${id}-${key}`}>{t(`fields.${key}.label`)}</Label>
      {control}
      <p className="text-xs text-muted-foreground">
        {t(`fields.${key}.help`)} {t('default', { value: fallback })}
      </p>
    </div>
  )

  const numbers = (rows: typeof PACE | typeof REPEAT | typeof DELAY) => (
    <div className="grid gap-3 tab:grid-cols-2">
      {rows.map(([key, min, max, step]) => (
        <div key={key} className="min-w-0">
          {field(
            key,
            t('number', { value: PROTECTION_DEFAULTS[key] }),
            <Input
              id={`${id}-${key}`}
              type="number"
              inputMode="decimal"
              min={min}
              max={max}
              step={step}
              value={draft[key]}
              placeholder={t('empty')}
              onChange={(e) => set(key, e.target.value)}
              data-testid={`protection-${key}`}
            />,
          )}
        </div>
      ))}
    </div>
  )

  const toggle = (key: 'warmedUp' | 'sundays') =>
    field(
      key,
      t('off'),
      <Switch
        id={`${id}-${key}`}
        checked={draft[key]}
        onCheckedChange={(on) => set(key, on)}
        data-testid={`protection-${key}`}
      />,
    )

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('title')}
      subtitle={t('subtitle', { name: channelName })}
      footerActions={
        <>
          <Button
            type="button"
            variant="ghost"
            className="order-first"
            disabled={pending}
            onClick={() => setConfirmReset(true)}
            data-testid="protection-reset"
          >
            {t('reset')}
          </Button>
          <Button type="submit" form={id} disabled={pending} data-testid="protection-save">
            {tSave('save')}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="flex flex-col gap-4"
        // Campo inválido dentro do recolhido não recebe foco: abre antes.
        onInvalidCapture={() => {
          if (details.current) details.current.open = true
        }}
        onSubmit={(event) => {
          event.preventDefault()
          save(toStored(draft))
        }}
      >
        {error ? (
          <Alert variant="danger" ref={(el) => el?.scrollIntoView({ block: 'nearest' })}>
            {tErrors(error as never)}
          </Alert>
        ) : null}
        <div className="flex flex-col gap-1">
          <h3 className="font-bold">{t('whatFor')}</h3>
          <p className="text-muted-foreground">{t('whatForText')}</p>
        </div>
        <Alert variant="ai" role="note">
          <p>{t('notYet')}</p>
        </Alert>

        <RadioGroup value={profile} onValueChange={choose} aria-label={t('profilesLabel')}>
          {PROFILES.map((name) => (
            <label key={name} className="flex min-h-11 gap-3 rounded-xl border p-3">
              <RadioGroupItem value={name} data-testid={`profile-${name}`} />
              <span className="flex min-w-0 flex-col">
                <strong>{t(`profiles.${name}.label`)}</strong>
                <span className="text-xs text-muted-foreground">{t(`profiles.${name}.text`)}</span>
              </span>
            </label>
          ))}
        </RadioGroup>

        {isLoosening(toStored(draft)) ? (
          <Alert variant="warn" data-testid="protection-risk">
            <TriangleAlert aria-hidden="true" />
            <p>{t('risk')}</p>
          </Alert>
        ) : null}

        <details ref={details} data-testid="manual-settings">
          <summary className="min-h-11 cursor-pointer py-2.5 font-bold">{t('manual')}</summary>
          <div className="flex flex-col gap-4">
            <p className="text-xs text-muted-foreground">{t('manualHint')}</p>
            <Group title={t('groups.warmup')}>
              {field(
                'numberStartedOn',
                t('noDate'),
                <Input
                  id={`${id}-numberStartedOn`}
                  type="date"
                  max={today}
                  value={draft.numberStartedOn}
                  onChange={(e) => set('numberStartedOn', e.target.value)}
                  data-testid="protection-numberStartedOn"
                />,
              )}
              {toggle('warmedUp')}
            </Group>

            <Group title={t('groups.when')}>
              <div className="grid gap-3 tab:grid-cols-2">
                {HOURS.map((key) => (
                  <div key={key} className="min-w-0">
                    {field(
                      key,
                      hour(PROTECTION_DEFAULTS[key]),
                      <NativeSelect
                        id={`${id}-${key}`}
                        value={draft[key]}
                        onChange={(e) => set(key, e.target.value)}
                        data-testid={`protection-${key}`}
                      >
                        <NativeSelectOption value="">{t('empty')}</NativeSelectOption>
                        {Array.from({ length: 25 }, (_, h) => (
                          <NativeSelectOption key={h} value={String(h)}>
                            {hour(h)}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>,
                    )}
                  </div>
                ))}
              </div>
              {field(
                'initiateDays',
                t('weekdays'),
                <div
                  id={`${id}-initiateDays`}
                  role="group"
                  aria-label={t('fields.initiateDays.label')}
                  className="flex flex-wrap gap-2"
                  data-testid="protection-initiateDays"
                >
                  {DAYS.map((day) => {
                    const on = draft.initiateDays.includes(day)
                    return (
                      <Button
                        key={day}
                        type="button"
                        size="sm"
                        variant={on ? 'default' : 'outline'}
                        aria-pressed={on}
                        onClick={() =>
                          set(
                            'initiateDays',
                            DAYS.filter((d) => (d === day ? !on : draft.initiateDays.includes(d))),
                          )
                        }
                      >
                        {t(`days.${day}`)}
                      </Button>
                    )
                  })}
                </div>,
              )}
              {toggle('sundays')}
            </Group>

            <Group title={t('groups.pace')}>{numbers(PACE)}</Group>
            <Group title={t('groups.repeat')}>{numbers(REPEAT)}</Group>
            <Group title={t('groups.delay')}>{numbers(DELAY)}</Group>
            <Group title={t('groups.zone')}>
              {field(
                'timezone',
                t('clinicZone', { zone: timezone }),
                <Input
                  id={`${id}-timezone`}
                  value={draft.timezone}
                  placeholder={t('empty')}
                  onChange={(e) => set('timezone', e.target.value)}
                  data-testid="protection-timezone"
                />,
              )}
            </Group>
          </div>
        </details>
      </form>
      {confirmReset ? (
        <ConfirmDialog
          title={tc('protectionReset.title')}
          description={tc('protectionReset.text')}
          confirmLabel={tc('protectionReset.yes')}
          onConfirm={() => {
            setConfirmReset(false)
            save({})
          }}
          onClose={() => setConfirmReset(false)}
        />
      ) : null}
    </SidePanel>
  )
}

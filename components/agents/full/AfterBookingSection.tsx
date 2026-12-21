'use client'
// "Depois de marcar" (B7Config3): o que o sistema envia e as chaves da clínica (só o administrador
// liga; fica registrado quem e quando). As chaves gravam na hora, por set_agent_clinic_key.
import { CheckIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Card } from '@/components/ui/card'
import { setAgentClinicKey } from '@/lib/ai/agents/actions'
import type { AdminKey, AgentDetail } from '@/lib/ai/agents/read'
import { semEfeito } from '@/lib/ai/agents/leitores'
import { formatInstant } from '@/lib/dates'
import { useAgentError } from '../use-agent-error'
import { Section, Segmented, SwitchRow, Tag, type SectionProps } from './parts'

const KEYS: AdminKey[] = ['charge_on_booking', 'register_dependent']

export function AfterBookingSection({
  values,
  setS,
  locked,
  agent,
  canKeys,
  dirty,
  timezone,
}: SectionProps & { agent: AgentDetail; canKeys: boolean; dirty: boolean; timezone: string }) {
  const t = useTranslations('agents.full.after')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [asking, setAsking] = useState<{ key: AdminKey; on: boolean } | null>(null)
  const s = values.s
  const keys = agent.base?.adminKeys

  const flip = (key: AdminKey, on: boolean) => {
    setError(null)
    startTransition(async () => {
      const result = await setAgentClinicKey(clinic, agent.id, key, on)
      setAsking(null)
      if (!result.ok) return setError(message(result.error))
      startTransition(() => router.refresh())
    })
  }
  // Ligar cria o rascunho e a tela recomeça dele: com texto por guardar, antes guarda.
  const keyLocked = !canKeys || pending || dirty || locked
  return (
    <Section id="after" title={t('title')}>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="gap-4 p-5">
          <div>
            <h3 className="text-lg font-bold text-ink">{t('card')}</h3>
            <p className="text-sm text-muted-foreground">{t('who')}</p>
          </div>
          <SwitchRow
            id="send_intake_form"
            label={t('intake')}
            hint={t('intakeHint')}
            help={t('intakeHelp')}
            soon={semEfeito('send_intake_form')}
            checked={s.send_intake_form}
            disabled={locked}
            onChange={(on) => setS({ send_intake_form: on })}
          />
          {s.send_intake_form ? (
            <Segmented
              id="send_intake_form_when"
              label={t('when')}
              help={t('whenHelp')}
              soon={semEfeito('send_intake_form_when')}
              value={s.send_intake_form_when}
              disabled={locked}
              options={[
                { value: 'first_visit', label: t('firstVisit') },
                { value: 'always', label: t('alwaysSend') },
              ]}
              onChange={(v) => setS({ send_intake_form_when: v })}
            />
          ) : null}
          <SwitchRow
            id="send_payment_details"
            label={t('payment')}
            hint={t('paymentHint')}
            help={t('paymentHelp')}
            soon={semEfeito('send_payment_details')}
            checked={s.send_payment_details}
            disabled={locked}
            onChange={(on) => setS({ send_payment_details: on })}
          />
          {s.send_payment_details ? (
            <Segmented
              id="send_payment_details_when"
              label={t('when')}
              help={t('whenHelp')}
              soon={semEfeito('send_payment_details_when')}
              value={s.send_payment_details_when}
              disabled={locked}
              options={[
                { value: 'first_visit', label: t('firstVisit') },
                { value: 'always', label: t('alwaysSend') },
              ]}
              onChange={(v) => setS({ send_payment_details_when: v })}
            />
          ) : null}
          <SwitchRow
            id="contract"
            label={t('contract')}
            hint={t('contractHint')}
            help={t('contractHelp')}
            soon
            tag={<Tag>{t('soon')}</Tag>}
          />
        </Card>
        <Card className="gap-4 p-5">
          <h3 className="text-lg font-bold text-ink">{t('keys')}</h3>
          {KEYS.map((key) => {
            const state = keys?.[key]
            return (
              <div key={key} className="flex flex-col gap-2">
                <SwitchRow
                  id={`key-${key}`}
                  label={t(`${key}.name` as 'charge_on_booking.name')}
                  hint={t(`${key}.hint` as 'charge_on_booking.hint')}
                  help={t(`${key}.help` as 'charge_on_booking.help')}
                  // Chave já ligada continua desligável: o administrador sempre pode recuar (lei 5).
                  soon={semEfeito(key) && !state?.on}
                  checked={state?.on ?? false}
                  disabled={keyLocked}
                  onChange={(on) => setAsking({ key, on })}
                />
                {state?.on && state.at ? (
                  <p className="flex items-center gap-1.5 rounded-lg bg-primary-soft px-3 py-2 text-xs text-primary-ink">
                    <CheckIcon aria-hidden="true" className="size-3.5 flex-none" />
                    {state.byName
                      ? t('on', {
                          name: state.byName,
                          date: formatInstant(state.at, locale, timezone, 'dayMonthTime'),
                        })
                      : t('onNoName', {
                          date: formatInstant(state.at, locale, timezone, 'dayMonthTime'),
                        })}
                  </p>
                ) : null}
              </div>
            )
          })}
          {!canKeys ? <p className="text-xs text-muted-foreground">{t('adminOnly')}</p> : null}
          {canKeys && dirty ? (
            <p className="text-xs text-muted-foreground">{t('saveFirst')}</p>
          ) : null}
          {error ? <Alert variant="danger">{error}</Alert> : null}
        </Card>
      </div>
      {asking ? (
        <ConfirmDialog
          title={t(asking.on ? 'confirmOnTitle' : 'confirmOffTitle')}
          description={t(
            `${asking.key}.${asking.on ? 'confirmOn' : 'confirmOff'}` as 'charge_on_booking.confirmOn',
          )}
          confirmLabel={t(asking.on ? 'turnOn' : 'turnOff')}
          onConfirm={() => flip(asking.key, asking.on)}
          onClose={() => setAsking(null)}
          pending={pending}
          error={null}
        />
      ) : null}
    </Section>
  )
}

'use client'
// "Enviar lembrete": a mensagem aparece para a pessoa conferir (e ajustar) antes; quem envia é
// ela, no WhatsApp Web, ou copiando. O texto padrão não cita o serviço (dado de saúde).
import { BellIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { waChatLink, waLink } from '@/lib/finance/wa-link'
import { fillTemplate } from '@/lib/messages/fill'
import { dayText } from './shared'

export function Reminder({ detail }: { detail: AppointmentDetail }) {
  const t = useTranslations('agenda.panel.reminder')
  const template = useTranslations('agenda.reminder')
  const id = useId()
  const [shown, setShown] = useState(false)
  const [edited, setEdited] = useState<string | null>(null)
  const [copied, setCopied] = useState<'copied' | 'copyFailed' | null>(null)
  const text =
    edited ??
    fillTemplate(template.raw('default') as string, {
      paciente: detail.patient.preferredName ?? detail.patient.name.split(/\s+/)[0],
      clinica: detail.clinicName,
      data: dayText(detail),
      hora: detail.time,
      profissional: detail.professional.name,
    })
  const phone = detail.patient.phone
  const href = phone ? (text.trim() ? waLink(phone, text) : waChatLink(phone)) : null

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('copied')
    } catch {
      setCopied('copyFailed')
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <Button
        type="button"
        variant="outline"
        aria-expanded={shown}
        className="h-auto min-h-14 w-full justify-start gap-3 py-2.5 text-left whitespace-normal"
        onClick={() => setShown(!shown)}
      >
        <BellIcon aria-hidden="true" />
        <span className="flex min-w-0 flex-col">
          <strong>{t('title')}</strong>
          <span className="text-xs font-normal">{t('hint')}</span>
        </span>
      </Button>
      {shown ? (
        <>
          <Field>
            <FieldLabel htmlFor={id}>{t('message')}</FieldLabel>
            <Textarea
              id={id}
              value={text}
              rows={5}
              onChange={(e) => {
                setEdited(e.target.value)
                setCopied(null)
              }}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {href ? (
              <Button asChild>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {t('open')}
                </a>
              </Button>
            ) : (
              <p className="w-full text-xs text-muted-foreground">{t('noPhone')}</p>
            )}
            <Button type="button" variant="outline" onClick={copy}>
              {t('copy')}
            </Button>
          </div>
          <p role="status" className="text-xs text-muted-foreground">
            {copied ? t(copied) : null}
          </p>
        </>
      ) : null}
    </section>
  )
}

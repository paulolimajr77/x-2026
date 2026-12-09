'use client'
// "Solicitar dados" (1.12; doc 12 §4b): mensagem editável com as três variáveis e prévia, e como
// enviar (WhatsApp Web, copiar o link ou e-mail). O link só é criado ao enviar ou copiar.
import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { IntakeHistorySection } from '@/components/patients/intake-history'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { waLink } from '@/lib/finance/wa-link'
import {
  createIntakeLink,
  emailIntakeLink,
  getIntakePanelData,
  type IntakePanelData,
} from '@/lib/patients/intake-actions'
import { fillIntakeMessage, INTAKE_MESSAGE_MAX } from '@/lib/patients/intake-data'

type Method = 'whatsapp' | 'copy' | 'email'
type Ready = Extract<IntakePanelData, { ok: true }>

export function RequestDataPanel({
  patientId,
  patientName,
  onClose,
}: {
  patientId: string
  patientName: string
  onClose: () => void
}) {
  const t = useTranslations('patients.intake')
  const clinic = useRenderedClinic()
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const [data, setData] = useState<Ready | null>(null)
  const [message, setMessage] = useState<string>(() => t.raw('defaultMessage') as string)
  const [method, setMethod] = useState<Method>('whatsapp')
  const [preview, setPreview] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const [notice, setNotice] = useState<'copied' | 'copyManually' | 'emailSent' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState(0)
  const [pending, startTransition] = useTransition()

  const errorText = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')

  useEffect(() => {
    let current = true
    getIntakePanelData(clinic, patientId)
      .then((res) => {
        if (!current) return
        if (!res.ok) setError(res.error)
        else {
          setData(res)
          if (!res.phone) setMethod('copy')
        }
      })
      .catch(() => current && setError('generic'))
    return () => {
      current = false
    }
  }, [clinic, patientId])

  const vars = (link: string) => ({
    paciente: data?.patientName ?? '',
    clinica: data?.clinicName ?? '',
    link,
  })

  const insert = (variable: string) => {
    const el = box.current
    const start = el?.selectionStart ?? message.length
    const end = el?.selectionEnd ?? message.length
    setMessage(
      `${message.slice(0, start)}{${variable}}${message.slice(end)}`.slice(0, INTAKE_MESSAGE_MAX),
    )
    el?.focus()
  }

  const conversation = (link: string) =>
    data?.phone ? waLink(data.phone, fillIntakeMessage(message, vars(link))) : null

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link)
      setNotice('copied')
    } catch {
      setNotice('copyManually')
    }
  }

  const send = () => {
    if (!data) return
    setError(null)
    setNotice(null)
    // A janela do WhatsApp tem de nascer no clique: depois da espera o navegador a bloqueia.
    const tab = method === 'whatsapp' ? window.open('about:blank', '_blank') : null
    if (tab) tab.opener = null
    startTransition(async () => {
      try {
        // WhatsApp e copiar reaproveitam o link desta tela; o e-mail sempre manda um novo.
        const res =
          method === 'email'
            ? await emailIntakeLink(clinic, patientId, message)
            : url
              ? { ok: true as const, url }
              : await createIntakeLink(clinic, patientId, method)
        if (!res.ok) {
          tab?.close()
          setError(res.error)
          // O e-mail falhou com o link novo já criado: é ele que vale agora.
          if ('url' in res && typeof res.url === 'string') setUrl(res.url)
          return
        }
        setUrl(res.url)
        if (method === 'email') setNotice('emailSent')
        else if (method === 'copy') await copy(res.url)
        else {
          const target = conversation(res.url)
          if (tab && target) tab.location.href = target
        }
      } catch {
        tab?.close()
        setError('generic')
      }
      setHistory((n) => n + 1)
    })
  }

  // E-mail sempre cria um link; WhatsApp e copiar só quando esta tela ainda não tem um. Se há
  // um link válido, criar outro o cancela: pergunta antes.
  const replaces =
    method === 'email' ? Boolean(url) || !!data?.hasOpenLink : !url && !!data?.hasOpenLink

  const options: { key: Method; label: string; hint: string; disabled: boolean }[] = [
    {
      key: 'whatsapp',
      label: t('whatsapp'),
      hint: data && !data.phone ? t('noPhone') : t('whatsappHint'),
      disabled: !data?.phone,
    },
    { key: 'copy', label: t('copy'), hint: t('copyHint'), disabled: !data },
    {
      key: 'email',
      label: t('email'),
      hint: !data
        ? ''
        : !data.email
          ? t('noEmail')
          : !data.emailReady
            ? t('emailOff')
            : t('emailHint', { email: data.email }),
      disabled: !data?.email || !data.emailReady,
    },
  ]
  const action =
    method === 'whatsapp' ? t('sendWhatsapp') : method === 'copy' ? t('sendCopy') : t('sendEmail')
  const whatsappHref = url && method === 'whatsapp' ? conversation(url) : null

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('title')}
      subtitle={patientName}
      actionLabel={pending ? t('working') : action}
      onAction={() => (replaces ? setConfirming(true) : send())}
      actionDisabled={pending || !data || message.trim() === ''}
    >
      <div className="flex flex-col gap-4" data-testid="request-data-panel">
        {error ? <Alert variant="danger">{errorText(error)}</Alert> : null}
        {confirming ? (
          <ConfirmDialog
            testId="intake-replace-confirm"
            title={t('replaceTitle')}
            description={t('replaceText', { name: patientName })}
            confirmLabel={t('replaceYes')}
            pending={pending}
            onClose={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false)
              send()
            }}
          />
        ) : null}
        {!data && !error ? <p className="text-sm">{t('loading')}</p> : null}

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-message`}>{t('message')}</Label>
          <Textarea
            id={`${id}-message`}
            ref={box}
            value={message}
            maxLength={INTAKE_MESSAGE_MAX}
            rows={5}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label={t('variables')}
          >
            {(
              [
                ['paciente', 'varPatient'],
                ['clinica', 'varClinic'],
                ['link', 'varLink'],
              ] as const
            ).map(([variable, label]) => (
              <Button
                key={variable}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => insert(variable)}
              >
                {t(label)}
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={preview}
              onClick={() => setPreview((v) => !v)}
            >
              {t('preview')}
            </Button>
          </div>
          {preview && data ? (
            <p
              className="rounded-md border bg-muted/40 p-3 text-sm break-words whitespace-pre-line"
              data-testid="intake-preview"
            >
              {fillIntakeMessage(message, vars(url ?? t('previewLink')))}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{t('note')}</p>
        </div>

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t('how')}</legend>
          <RadioGroup value={method} onValueChange={(v) => setMethod(v as Method)}>
            {options.map((option) => (
              <Label
                key={option.key}
                htmlFor={`${id}-${option.key}`}
                className="flex min-h-11 items-start gap-3"
              >
                <RadioGroupItem
                  id={`${id}-${option.key}`}
                  value={option.key}
                  disabled={option.disabled}
                />
                <span className="min-w-0">
                  <span className="block">{option.label}</span>
                  <span className="block text-xs font-normal break-words text-muted-foreground">
                    {option.hint}
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          <p className="text-xs text-muted-foreground">
            {t('auto')}: {t('autoHint')}
          </p>
        </fieldset>

        {url ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-url`}>{t('linkLabel')}</Label>
            <Input
              id={`${id}-url`}
              readOnly
              value={url}
              onFocus={(e) => e.target.select()}
              data-testid="intake-url"
            />
            {whatsappHref ? (
              <a
                className="text-sm underline"
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="intake-whatsapp"
              >
                {t('openWhatsapp')}
              </a>
            ) : null}
          </div>
        ) : null}
        {notice ? (
          <Alert variant="ok" role="status">
            {t(notice)}
          </Alert>
        ) : null}

        <IntakeHistorySection patientId={patientId} reload={history} />
      </div>
    </SidePanel>
  )
}

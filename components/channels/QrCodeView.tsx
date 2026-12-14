'use client'
import Image from 'next/image'
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getConnectionState, requestPairingCode } from '@/lib/channels/actions'

const POLL_MS = 3_000
const QR_MS = 20_000

/** "+351910000001" -> "+351 910 000 001". O que não reconhece volta como veio. */
export const formatPhoneInternational = (e164: string) =>
  parsePhoneNumberFromString(e164)?.formatInternational() ?? e164

/**
 * Consulta o estado a cada 3 s enquanto o canal está conectando (uma chamada por vez) e, se
 * pedido, renova o QR a cada 20 s. Com `once` (canal já ligado, conferido ao abrir a tela) é uma
 * consulta só, mesmo que falhe: com o WAHA fora do ar ela não pode prender a fila das ações.
 */
export function useChannelPoll(channelId: string, active: boolean, withQr = false, once = false) {
  const clinic = useRenderedClinic()
  const [state, setState] = useState<{
    status?: string
    phone?: string | null
    qr?: string
    /** Quando o código atual chegou. */
    qrAt?: number
    error?: string
  }>({})

  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    let qrAt = 0
    const tick = async () => {
      const wantQr = withQr && Date.now() - qrAt >= QR_MS
      // Rede caiu no meio: tenta de novo na próxima volta.
      const result = await getConnectionState(clinic, channelId, wantQr).catch(() => null)
      if (stopped) return
      if (result) {
        if (result.qr) qrAt = Date.now()
        setState((previous) => ({
          status: result.status ?? previous.status,
          phone: result.phone ?? previous.phone,
          qr: result.qr ?? previous.qr,
          qrAt: result.qr ? qrAt : previous.qrAt,
          error: result.error,
        }))
        if (result.status === 'connected') return
      }
      if (once) return
      timer = setTimeout(tick, POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      clearTimeout(timer)
      // O lido vale só enquanto se consulta: um "ligado" guardado impede o redesenho depois do "Religar".
      setState({})
    }
  }, [active, channelId, clinic, once, withQr])

  return state
}

function PairingCode({ channelId }: { channelId: string }) {
  const t = useTranslations('whatsappChannels')
  const clinic = useRenderedClinic()
  const id = useId()
  const [phone, setPhone] = useState('')
  const [answer, setAnswer] = useState<{ code?: string; error?: string }>({})
  const [pending, startTransition] = useTransition()

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        startTransition(async () => {
          setAnswer(await requestPairingCode(clinic, channelId, phone))
        })
      }}
    >
      {answer.error ? <Alert variant="danger">{t(`errors.${answer.error}` as never)}</Alert> : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{t('pairing.phone')}</Label>
        <Input
          id={id}
          type="tel"
          required
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">{t('pairing.phoneHint')}</p>
      </div>
      <Button type="submit" variant="outline" disabled={pending} className="self-start">
        {t('pairing.request')}
      </Button>
      {answer.code ? (
        <div
          role="status"
          className="flex flex-col items-center gap-2 rounded-xl border p-4 text-center"
        >
          <span className="text-xs font-bold text-muted-foreground uppercase">
            {t('pairing.write')}
          </span>
          <strong className="font-mono text-2xl tracking-widest break-all">{answer.code}</strong>
          <span className="text-sm text-muted-foreground">{t('pairing.hint')}</span>
        </div>
      ) : null}
    </form>
  )
}

/** Contagem até o código ser trocado. */
function RenewsIn({ since }: { since: number }) {
  const t = useTranslations('whatsappChannels.qr')
  const [now, setNow] = useState(since)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((since + QR_MS - now) / 1000))
  return <span className="text-xs text-muted-foreground">{t('renews', { seconds })}</span>
}

export function QrCodeView({
  channelId,
  onConnected,
}: {
  channelId: string
  onConnected: (connected: { phone: string | null }) => void
}) {
  const t = useTranslations('whatsappChannels')
  const { status, phone, qr, qrAt, error } = useChannelPoll(channelId, true, true)

  useEffect(() => {
    if (status === 'connected') onConnected({ phone: phone ?? null })
  }, [status, phone, onConnected])

  const step = { b: (chunks: React.ReactNode) => <strong>{chunks}</strong> }

  return (
    <div className="flex flex-col gap-3">
      {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
      {status === 'error' || status === 'disconnected' ? (
        <Alert variant="warn">{t('qr.stopped')}</Alert>
      ) : null}
      <Tabs defaultValue="qr">
        <TabsList>
          <TabsTrigger value="qr">{t('qr.tab')}</TabsTrigger>
          <TabsTrigger value="code">{t('pairing.tab')}</TabsTrigger>
        </TabsList>
        <TabsContent value="qr" className="flex flex-col items-center gap-3">
          {qr ? (
            <Image
              src={qr}
              alt={t('qr.alt')}
              width={264}
              height={264}
              unoptimized
              className="max-w-full rounded-lg border bg-white p-2"
              data-testid="qr-image"
            />
          ) : (
            <p role="status" className="text-muted-foreground">
              {t('qr.loading')}
            </p>
          )}
          <p className="flex flex-wrap items-center justify-center gap-2">
            <Badge variant="warn">{t('qr.waiting')}</Badge>
            {qrAt ? <RenewsIn key={qrAt} since={qrAt} /> : null}
          </p>
          <ol className="w-full list-decimal pl-5 text-xs">
            <li>{t('qr.step1')}</li>
            <li>{t.rich('qr.step2', step)}</li>
            <li>{t('qr.step3')}</li>
          </ol>
        </TabsContent>
        <TabsContent value="code">
          <PairingCode channelId={channelId} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

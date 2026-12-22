'use client'
// O som de "Aguarda uma pessoa": ouvir, trocar (MP3, OGG ou WAV de até 1 MB) e voltar ao do sistema
// (com confirmação). Troca e remoção valem na hora, sem o botão "Salvar" da aba: o arquivo vai pela
// rota própria, que confere permissão, clínica e o tipo pelos bytes.
import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { HelpTip } from '@/components/ui/help-tip'
import { MAX_SOUND_BYTES } from '@/lib/notifications/sound-file'
import { playCustomSound, playSound } from '@/lib/notifications/sounds'

const KNOWN_ERRORS = ['tooBig', 'unsupported', 'empty', 'storage', 'forbidden', 'clinicChanged']

export function SoundField({ initialSoundId }: { initialSoundId: string | null }) {
  const t = useTranslations('noticeSettings')
  const clinic = useRenderedClinic()
  const input = useRef<HTMLInputElement>(null)
  const [soundId, setSoundId] = useState(initialSoundId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const endpoint = `/api/v1/settings/sounds/handoff?org=${clinic}`

  const fail = (code: unknown) =>
    setError(typeof code === 'string' && KNOWN_ERRORS.includes(code) ? code : 'generic')

  const call = async (init: RequestInit) => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(endpoint, init)
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        soundId?: string
        error?: string
      } | null
      if (!res.ok || !body?.ok) return fail(body?.error)
      return body
    } catch {
      return fail(null)
    } finally {
      setBusy(false)
    }
  }

  const upload = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_SOUND_BYTES) return setError('tooBig')
    const form = new FormData()
    form.set('file', file)
    const body = await call({ method: 'POST', body: form })
    if (body?.soundId) setSoundId(body.soundId)
    if (input.current) input.current.value = ''
  }

  const reset = async () => {
    setAsking(false)
    if (await call({ method: 'DELETE' })) setSoundId(null)
  }

  const play = () =>
    soundId ? playCustomSound(`${endpoint}&v=${soundId}`, 'attention') : playSound('attention')

  return (
    <Card className="max-w-3xl min-w-0" data-testid="notice-sound">
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="text-base font-semibold text-ink">{t('sound.label')}</h2>
          <HelpTip label={t('sound.label')}>{t('sound.help')}</HelpTip>
        </div>
        <p className="text-sm text-muted-foreground">
          {soundId ? t('sound.current') : t('sound.system')}
        </p>
        <div className="flex flex-wrap items-center gap-2 max-desk:*:min-h-11">
          <Button type="button" variant="outline" data-testid="sound-play" onClick={play}>
            {t('sound.play')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? t('sound.uploading') : t('sound.upload')}
          </Button>
          <input
            ref={input}
            type="file"
            hidden
            data-testid="sound-upload"
            aria-label={t('sound.upload')}
            accept="audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav"
            onChange={(event) => void upload(event.target.files?.[0])}
          />
          {soundId ? (
            <Button
              type="button"
              variant="outline"
              data-testid="sound-reset"
              disabled={busy}
              onClick={() => setAsking(true)}
            >
              {t('sound.reset.label')}
            </Button>
          ) : null}
        </div>
        {error ? <Alert variant="danger">{t(`sound.errors.${error}` as never)}</Alert> : null}
      </CardContent>
      {asking ? (
        <ConfirmDialog
          title={t('sound.reset.title')}
          description={t('sound.reset.description')}
          confirmLabel={t('sound.reset.action')}
          onClose={() => setAsking(false)}
          onConfirm={() => void reset()}
        />
      ) : null}
    </Card>
  )
}

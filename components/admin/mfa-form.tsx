'use client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createSupabaseBrowserClient } from '@/lib/supabase/browser'

type Mode =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'verify'; factorId: string }
  | { kind: 'enroll'; factorId: string; qr: string; secret: string }

/**
 * Segundo fator (TOTP) do administrador. Sem fator confirmado: cadastra (mostra QR e chave) e
 * confirma o primeiro código. Com fator: só pede o código. Ao confirmar, a sessão sobe para
 * aal2 e a área /admin abre.
 */
export function MfaForm() {
  const t = useTranslations('admin.mfa')
  const id = useId()
  const router = useRouter()
  const [mode, setMode] = useState<Mode>({ kind: 'loading' })
  const [code, setCode] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [pending, setPending] = useState(false)
  const supabase = useRef(createSupabaseBrowserClient())

  useEffect(() => {
    let cancelled = false
    async function start() {
      const auth = supabase.current.auth
      const { data, error } = await auth.mfa.listFactors()
      if (cancelled) return
      if (error) return setMode({ kind: 'failed' })
      const verified = data.totp[0]
      if (verified) return setMode({ kind: 'verify', factorId: verified.id })
      // Cadastro abandonado antes: apaga os fatores não confirmados e começa de novo.
      for (const f of data.all.filter((x) => x.status === 'unverified')) {
        await auth.mfa.unenroll({ factorId: f.id })
      }
      const enrolled = await auth.mfa.enroll({ factorType: 'totp' })
      if (cancelled) return
      if (enrolled.error || !enrolled.data) return setMode({ kind: 'failed' })
      setMode({
        kind: 'enroll',
        factorId: enrolled.data.id,
        qr: enrolled.data.totp.qr_code,
        secret: enrolled.data.totp.secret,
      })
    }
    void start()
    return () => {
      cancelled = true
    }
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (mode.kind !== 'verify' && mode.kind !== 'enroll') return
    setPending(true)
    setInvalid(false)
    const { error } = await supabase.current.auth.mfa.challengeAndVerify({
      factorId: mode.factorId,
      code: code.trim(),
    })
    setPending(false)
    if (error) {
      setInvalid(true)
      return
    }
    router.replace('/admin')
    router.refresh()
  }

  return (
    <>
      {mode.kind === 'loading' ? <p className="text-center">{t('loading')}</p> : null}
      {mode.kind === 'failed' ? <Alert variant="danger">{t('failed')}</Alert> : null}
      {mode.kind === 'enroll' || mode.kind === 'verify' ? (
        <form onSubmit={submit} className="flex flex-col gap-3.5">
          <p className="text-center text-xs text-muted-foreground">
            {mode.kind === 'enroll' ? t('enrollIntro') : t('verifyIntro')}
          </p>
          {mode.kind === 'enroll' ? (
            <>
              {/* O QR precisa de fundo branco também no tema escuro. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={mode.qr}
                alt=""
                width={180}
                height={180}
                className="self-center rounded-lg border bg-white p-2"
              />
              <p className="text-center">
                {t('secret')}:{' '}
                <code data-testid="mfa-secret" className="break-all">
                  {mode.secret}
                </code>
              </p>
            </>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-code`}>{t('code')}</Label>
            <Input
              id={`${id}-code`}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          {invalid ? (
            <Alert variant="danger" data-testid="mfa-error">
              {t('invalidCode')}
            </Alert>
          ) : null}
          <Button type="submit" disabled={pending} className="w-full">
            {t('verify')}
          </Button>
        </form>
      ) : null}
    </>
  )
}

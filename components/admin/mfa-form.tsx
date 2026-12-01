'use client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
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
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {mode.kind === 'loading' ? <p className="text-sm">{t('loading')}</p> : null}
      {mode.kind === 'failed' ? (
        <p role="alert" className="text-sm text-destructive">
          {t('failed')}
        </p>
      ) : null}
      {mode.kind === 'enroll' || mode.kind === 'verify' ? (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {mode.kind === 'enroll' ? t('enrollIntro') : t('verifyIntro')}
          </p>
          {mode.kind === 'enroll' ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={mode.qr}
                alt=""
                width={180}
                height={180}
                className="self-center rounded-md border bg-white p-2"
              />
              <p className="text-sm">
                {t('secret')}:{' '}
                <code data-testid="mfa-secret" className="break-all">
                  {mode.secret}
                </code>
              </p>
            </>
          ) : null}
          <label className="flex flex-col gap-1 text-sm">
            {t('code')}
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="rounded-md border bg-background px-3 py-2"
            />
          </label>
          {invalid ? (
            <p role="alert" className="text-sm text-destructive" data-testid="mfa-error">
              {t('invalidCode')}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            {t('verify')}
          </button>
        </form>
      ) : null}
    </>
  )
}

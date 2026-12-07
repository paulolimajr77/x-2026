'use client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { startMfa, verifyMfa } from '@/lib/admin/mfa-actions'

type Mode =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'verify'; factorId: string }
  | { kind: 'enroll'; factorId: string; qr: string; secret: string }

/**
 * Segundo fator (TOTP) do administrador. Sem fator confirmado: cadastra (mostra QR e chave) e
 * confirma o primeiro código. Com fator: só pede o código. Ao confirmar, a sessão sobe para
 * aal2 e a área /admin abre. Tudo pelo servidor (lib/admin/mfa-actions): o cookie de sessão é
 * HttpOnly e o navegador não fala com o servidor de login (1.32-A).
 */
export function MfaForm() {
  const t = useTranslations('admin.mfa')
  const id = useId()
  const router = useRouter()
  const [mode, setMode] = useState<Mode>({ kind: 'loading' })
  const [code, setCode] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    let cancelled = false
    startMfa()
      .then((result) => {
        if (!cancelled) setMode(result)
      })
      .catch(() => {
        if (!cancelled) setMode({ kind: 'failed' })
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (mode.kind !== 'verify' && mode.kind !== 'enroll') return
    setPending(true)
    setInvalid(false)
    const result = await verifyMfa(mode.factorId, code.trim()).catch(() => null)
    setPending(false)
    if (!result?.ok) {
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

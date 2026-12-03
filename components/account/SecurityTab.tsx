'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { endOtherSessions, endSession, sendPasswordLink } from '@/lib/account/actions'
import type { AccountFormState } from '@/lib/account/schema'
import { PasswordForm } from './PasswordForm'

export type SessionView = {
  id: string
  os: string
  browser: string
  /** Último uso, já no fuso e no idioma da clínica. */
  lastUsed: string
  current: boolean
}

export function SecurityTab({
  userId,
  needsCode,
  email,
  hasPassword,
  hasGoogle,
  sessions,
}: {
  userId: string
  /** Tem segundo fator verificado: trocar a senha pede o código. */
  needsCode: boolean
  email: string
  hasPassword: boolean
  hasGoogle: boolean
  sessions: SessionView[]
}) {
  const t = useTranslations('myProfile')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [changing, setChanging] = useState(false)
  const [linkSent, setLinkSent] = useState(false)
  const run = (job: () => Promise<AccountFormState>, done?: () => void) =>
    startTransition(async () => {
      setError(null)
      const result = await job()
      if (result.status === 'error') setError(result.error ?? 'generic')
      else done?.()
    })
  const device = ({ os, browser }: SessionView) =>
    os && browser ? t('security.device', { browser, os }) : browser || os || t('security.unknown')

  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-3 px-5 max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold">{t('security.methods')}</h2>
        <p className="break-all text-muted-foreground">{t('security.email', { email })}</p>
        <div
          className="flex flex-wrap items-center justify-between gap-3"
          data-testid="method-password"
        >
          <div>
            <p className="font-bold">{t('security.password')}</p>
            <p className="text-xs text-muted-foreground">
              {t(hasPassword ? 'security.passwordSet' : 'security.passwordUnset')}
            </p>
          </div>
          {hasPassword ? (
            <Button
              type="button"
              variant="outline"
              className="max-desk:min-h-11"
              aria-expanded={changing}
              data-testid="password-change"
              onClick={() => setChanging((open) => !open)}
            >
              {t('security.changePassword')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="max-desk:min-h-11"
              data-testid="password-link"
              disabled={pending || linkSent}
              onClick={() =>
                run(
                  () => sendPasswordLink(userId),
                  () => setLinkSent(true),
                )
              }
            >
              {t('security.sendLink')}
            </Button>
          )}
        </div>
        {changing ? <PasswordForm userId={userId} needsCode={needsCode} /> : null}
        {linkSent ? (
          <Alert variant="ok" role="status" data-testid="password-link-sent">
            {t('security.linkSent', { email })}
          </Alert>
        ) : null}
        {hasGoogle ? (
          <div data-testid="method-google">
            <p className="font-bold">Google</p>
            <p className="text-xs text-muted-foreground">{t('security.connected')}</p>
          </div>
        ) : null}
      </Card>

      <Card className="gap-3 px-5 max-tab:px-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[1.1em] font-semibold">
            {t('security.sessions', { count: sessions.length })}
          </h2>
          {sessions.some((s) => !s.current) ? (
            <Button
              type="button"
              variant="outline"
              className="max-desk:min-h-11"
              data-testid="sessions-end-all"
              disabled={pending}
              onClick={() => run(() => endOtherSessions(userId))}
            >
              {t('security.endAll')}
            </Button>
          ) : null}
        </div>
        {error ? (
          <Alert variant="danger" role="alert">
            {t.has(`errors.${error}` as never)
              ? t(`errors.${error}` as never)
              : t('errors.generic')}
          </Alert>
        ) : null}
        <ul className="flex flex-col divide-y">
          {sessions.map((s) => (
            <li
              key={s.id}
              data-testid="session-row"
              data-current={s.current}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="font-bold break-words">{device(s)}</p>
                <p className="text-xs text-muted-foreground">
                  {t('security.lastUsed', { when: s.lastUsed })}
                </p>
              </div>
              {s.current ? (
                <Badge variant="ok">{t('security.thisDevice')}</Badge>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="max-desk:min-h-11"
                  data-testid="session-end"
                  disabled={pending}
                  onClick={() => run(() => endSession(userId, s.id))}
                >
                  {t('security.end')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t('security.expiry')}</p>
      </Card>
    </div>
  )
}

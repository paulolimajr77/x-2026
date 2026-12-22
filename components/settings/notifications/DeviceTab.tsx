'use client'
// "Neste aparelho": a permissão do navegador e a tabela dos 3 avisos × Na tela, No navegador, Som.
// Tudo fica no navegador desta pessoa, por pessoa e clínica (lib/notifications/prefs.ts).
import { useTranslations } from 'next-intl'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { HelpTip } from '@/components/ui/help-tip'
import { Switch } from '@/components/ui/switch'
import { useNotificationPermission } from '@/hooks/notifications/useNotificationPermission'
import {
  NOTIFY_KIND_IDS,
  PREFS_EVENT,
  PREF_CHANNELS,
  prefsKey,
  readPrefs,
  writePrefs,
  type PrefChannel,
} from '@/lib/notifications/prefs'
import type { NotifyKind } from '@/lib/notifications/kinds'

/** O texto guardado, como valor estável para o React (o objeto lido muda a cada leitura). */
function usePrefsRaw(userId: string, orgId: string): string | null {
  const key = prefsKey(userId, orgId)
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener(PREFS_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(PREFS_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [])
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return window.localStorage.getItem(key)
      } catch {
        return null
      }
    },
    () => null,
  )
}

function PermissionCard() {
  const t = useTranslations('noticeSettings')
  const { permission, enabled, request, setEnabled } = useNotificationPermission()
  return (
    <Card className="max-w-3xl min-w-0">
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="text-base font-semibold text-ink">{t('permission.title')}</h2>
          <HelpTip label={t('permission.title')}>{t('permission.help')}</HelpTip>
        </div>
        <p data-testid="perm-state" data-state={permission} className="text-sm">
          {t(`permission.states.${permission}`)}
        </p>
        {permission === 'default' ? (
          <div>
            <Button type="button" data-testid="perm-ask" onClick={() => void request()}>
              {t('permission.ask')}
            </Button>
          </div>
        ) : null}
        {permission === 'denied' ? (
          <Alert variant="warn" data-testid="perm-unblock">
            {t('permission.unblock')}
          </Alert>
        ) : null}
        {permission === 'granted' ? (
          <div className="flex items-center gap-3">
            <Switch
              id="alerts-switch"
              data-testid="alerts-switch"
              checked={enabled}
              onCheckedChange={setEnabled}
              aria-label={t('permission.alerts.label')}
            />
            <label htmlFor="alerts-switch" className="text-sm font-medium">
              {t('permission.alerts.label')}
            </label>
            <HelpTip label={t('permission.alerts.label')}>{t('permission.alerts.help')}</HelpTip>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function DeviceTab({ userId }: { userId: string }) {
  const t = useTranslations('noticeSettings')
  const orgId = useRenderedClinic()
  const { enabled } = useNotificationPermission()
  const raw = usePrefsRaw(userId, orgId)
  // `raw` entra só para refazer a leitura quando o armazenamento muda.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const prefs = useMemo(() => readPrefs(userId, orgId), [userId, orgId, raw])

  const change = (kind: NotifyKind, channel: PrefChannel, value: boolean) => {
    const next = structuredClone(prefs)
    next[kind][channel] = value
    writePrefs(userId, orgId, next)
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-muted-foreground">{t('deviceIntro')}</p>
      <PermissionCard />
      <Card className="max-w-3xl min-w-0" data-testid="device-prefs">
        <CardContent className="flex flex-col gap-1">
          <div
            role="row"
            className="grid grid-cols-[1fr_repeat(3,5.5rem)] items-center gap-2 border-b pb-2 text-sm font-semibold max-tab:hidden"
          >
            <span>{t('table.kind')}</span>
            {PREF_CHANNELS.map((channel) => (
              <span key={channel} className="flex items-center justify-center gap-0.5">
                {t(`table.${channel}`)}
                <HelpTip label={t(`table.${channel}`)}>{t(`columns.${channel}`)}</HelpTip>
              </span>
            ))}
          </div>
          {NOTIFY_KIND_IDS.map((kind) => (
            <div
              key={kind}
              role="row"
              className="grid grid-cols-[1fr_repeat(3,5.5rem)] items-center gap-2 border-b py-2 last:border-b-0 max-tab:grid-cols-1"
            >
              <span className="flex items-center gap-1.5 font-medium text-ink">
                {t(`kinds.${kind}.label`)}
                <HelpTip label={t(`kinds.${kind}.label`)}>{t(`kinds.${kind}.help`)}</HelpTip>
              </span>
              {PREF_CHANNELS.map((channel) => (
                <label
                  key={channel}
                  className="flex items-center justify-center gap-2 text-sm max-tab:justify-between"
                >
                  <span className="hidden max-tab:inline">{t(`table.${channel}`)}</span>
                  <Switch
                    data-testid={`pref-${kind}-${channel}`}
                    checked={prefs[kind][channel]}
                    disabled={channel === 'browser' && !enabled}
                    onCheckedChange={(value) => change(kind, channel, value)}
                    aria-label={t('table.cell', {
                      kind: t(`kinds.${kind}.label`),
                      channel: t(`table.${channel}`),
                    })}
                  />
                </label>
              ))}
            </div>
          ))}
          <div
            data-testid="push-soon"
            className="mt-2 flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 p-3"
          >
            <Switch disabled checked={false} aria-label={t('push.label')} />
            <span className="font-medium text-ink">{t('push.label')}</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
              {t('push.soon')}
            </span>
            <HelpTip label={t('push.label')}>{t('push.help')}</HelpTip>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useConnectionTest, TestResult } from '@/components/admin/waha-connection-test'
import { ProxyBlock, type ProxyView } from '@/components/admin/waha-proxy'
import { RowMenu } from '@/components/layout/RowMenu'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'

export type ServerView = {
  id: string
  name: string
  baseUrl: string
  last4: string | null
  maxSessions: number
  engine: string
  usedSessions: number
  enabled: boolean
  signs: boolean
  signedCount: number
  unsignedCount: number
  proxy: ProxyView | null
}

export function ServerCard({
  server: s,
  busy,
  onToggle,
  onEdit,
  onDelete,
}: {
  server: ServerView
  busy: boolean
  onToggle: (change: Partial<Pick<ServerView, 'enabled' | 'signs'>>) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const t = useTranslations('adminWaha')
  const [menu, setMenu] = useState(false)
  const connection = useConnectionTest()
  // Sem chave nova: o servidor testa o endereço e a chave gravados.
  const test = () => {
    const fd = new FormData()
    fd.set('id', s.id)
    fd.set('baseUrl', s.baseUrl)
    connection.run(fd)
  }
  const used = t('numbersUsed', { used: s.usedSessions, max: s.maxSessions })

  return (
    <Card className="min-w-0" data-testid="waha-server-row">
      <CardContent className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[1.1em] font-semibold break-words">{s.name}</h2>
            <p className="text-xs break-all text-muted-foreground">
              {`${s.baseUrl} · ${t('keyAndAddress', { last4: s.last4 ?? '' })}`}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Badge variant={s.enabled ? 'ok' : 'neutral'}>{t(s.enabled ? 'on' : 'off')}</Badge>
            <Switch
              checked={s.enabled}
              disabled={busy}
              aria-label={t('enabledSwitch', { name: s.name })}
              onCheckedChange={(enabled) => onToggle({ enabled })}
            />
            <RowMenu
              label={t('menu', { name: s.name })}
              testId="waha-server-menu"
              open={menu}
              onOpenChange={setMenu}
            >
              <DropdownMenuItem onSelect={onEdit}>{t('edit')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={test}>{t('test')}</DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onSelect={onDelete}
                data-testid="waha-server-delete"
              >
                {t('delete')}
              </DropdownMenuItem>
            </RowMenu>
          </div>
        </div>
        <TestResult {...connection} />
        <div className="flex flex-col gap-1.5">
          <p className="font-semibold">{used}</p>
          <Progress value={s.usedSessions} max={s.maxSessions} aria-label={used} />
        </div>
        <p>{t('engine', { engine: s.engine })}</p>
        <div className="border-t pt-3">
          <ProxyBlock target="server" id={s.id} name={t('proxy.default')} proxy={s.proxy} />
        </div>
        <div className="flex items-center justify-between gap-3 border-t pt-3">
          <div className="min-w-0">
            <p className="font-semibold">{t('signsCard')}</p>
            <p className="text-xs text-muted-foreground">
              {t('signedCount', { count: s.signedCount })}
              {s.unsignedCount > 0 ? ` ${t('unsignedCount', { count: s.unsignedCount })}` : null}
            </p>
          </div>
          <Switch
            checked={s.signs}
            disabled={busy}
            aria-label={t('signsCard')}
            onCheckedChange={(signs) => onToggle({ signs })}
          />
        </div>
      </CardContent>
    </Card>
  )
}

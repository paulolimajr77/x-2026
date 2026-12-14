import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { AiPricesCard } from '@/components/admin/AiPricesCard'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getAiCatalogStatus, listPlatformAiClinics, listPlatformAiPrices } from '@/lib/admin/data'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { ADMIN_LOCALE } from '@/lib/admin/locale'
import type { AiProvider } from '@/lib/ai/catalog'
import { AI_CURRENCY_SYMBOL } from '@/lib/ai/currency'
import { centsToInput } from '@/lib/money'

// A IA incluída de cada clínica. Não há chave global: cada uma tem a sua, na ficha dela.
export default async function AdminAiPage() {
  await requirePlatformAdmin()
  const [clinics, prices, catalog] = await Promise.all([
    listPlatformAiClinics(),
    listPlatformAiPrices(),
    getAiCatalogStatus(),
  ])
  // A fonte mais atrasada: se uma parou de atualizar, a data não pode esconder. ISO: ordem do texto.
  const catalogSyncedAt =
    catalog
      .map((s) => s.synced_at)
      .sort()
      .at(0) ?? null
  const [t, tAdmin, tAi] = await Promise.all([
    getTranslations({ locale: ADMIN_LOCALE, namespace: 'adminAi' }),
    getTranslations({ locale: ADMIN_LOCALE, namespace: 'admin' }),
    getTranslations({ locale: ADMIN_LOCALE, namespace: 'aiSettings' }),
  ])

  return (
    <>
      <PageHeader
        breadcrumb={`${tAdmin('platform')} / ${t('title')}`}
        title={t('title')}
        subtitle={t('description')}
      />
      <Card className="gap-0 py-0">
        {clinics.length === 0 ? (
          <p className="p-[18px] text-muted-foreground">{tAdmin('list.empty')}</p>
        ) : (
          <Table className="table-cards" data-testid="ai-clinics-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t('list.clinic')}</TableHead>
                <TableHead>{tAi('pointProvider')}</TableHead>
                <TableHead>{tAi('pointModel')}</TableHead>
                <TableHead>{t('list.key')}</TableHead>
                <TableHead>{tAi('included.allowance')}</TableHead>
                <TableHead>{tAdmin('list.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clinics.map((c) => (
                <TableRow key={c.organization_id}>
                  <TableCell data-label={t('list.clinic')} className="whitespace-normal">
                    <strong className="break-words">{c.name}</strong>
                  </TableCell>
                  <TableCell data-label={tAi('pointProvider')}>
                    {c.provider ? tAi(`providers.${c.provider as AiProvider}`) : '—'}
                  </TableCell>
                  <TableCell data-label={tAi('pointModel')} className="whitespace-normal">
                    <span className="break-all">{c.model ?? '—'}</span>
                  </TableCell>
                  <TableCell data-label={t('list.key')}>
                    <Badge variant={!c.provider ? 'neutral' : c.validated ? 'ok' : 'warn'}>
                      {t(!c.provider ? 'list.none' : c.validated ? 'list.ok' : 'list.notValidated')}
                    </Badge>
                  </TableCell>
                  <TableCell data-label={tAi('included.allowance')}>
                    {c.allowance_usd_cents === null
                      ? '—'
                      : `${AI_CURRENCY_SYMBOL} ${centsToInput(c.allowance_usd_cents)}`}
                  </TableCell>
                  <TableCell data-label={tAdmin('list.actions')}>
                    <Button asChild variant="outline" className="min-h-11">
                      <Link href={`/admin/clinics/${c.organization_id}#ia-incluida`}>
                        {tAdmin('list.open')}
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <AiPricesCard prices={prices} catalogSyncedAt={catalogSyncedAt} />
    </>
  )
}

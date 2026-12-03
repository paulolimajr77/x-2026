import { Search } from 'lucide-react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { CLINIC_STATUSES, type ClinicRow } from '@/lib/admin/data'
import { ADMIN_LOCALE } from '@/lib/admin/locale'
import { CLINIC_STATUS_BADGE, CURRENCY_SYMBOL } from './clinic-format'

/**
 * Cartão "Clínicas": busca e filtros (envio por endereço, em /admin/clinics) e a lista, que vira
 * cartões no celular.
 */
export async function ClinicsCard({
  clinics,
  search = '',
  status = '',
  country = '',
}: {
  clinics: ClinicRow[]
  search?: string
  status?: string
  country?: string
}) {
  const t = await getTranslations({ locale: ADMIN_LOCALE, namespace: 'admin' })
  const month = new Intl.DateTimeFormat(ADMIN_LOCALE, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  // "dez. de 2026" vira "dez/2026", como no desenho.
  const since = (iso: string) => month.format(new Date(iso)).replace('.', '').replace(' de ', '/')

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-3.5 max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold">{t('clinics')}</h2>
        <form
          action="/admin/clinics"
          role="search"
          className="flex min-w-0 flex-1 basis-[34rem] flex-wrap items-center justify-end gap-2 max-tab:basis-full"
        >
          <div className="relative min-w-0 flex-1 basis-40 max-tab:basis-full">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              name="q"
              defaultValue={search}
              aria-label={t('list.search')}
              placeholder={t('list.search')}
              className="bg-background pl-9"
            />
          </div>
          <div className="w-36 min-w-0 max-tab:flex-1 max-tab:basis-[150px]">
            <NativeSelect
              name="country"
              defaultValue={country}
              aria-label={t('list.countryFilter')}
            >
              <NativeSelectOption value="">
                {t('list.countryFilter')}: {t('list.all')}
              </NativeSelectOption>
              <NativeSelectOption value="BR">{t('countries.BR')}</NativeSelectOption>
              <NativeSelectOption value="PT">{t('countries.PT')}</NativeSelectOption>
            </NativeSelect>
          </div>
          <div className="w-40 min-w-0 max-tab:flex-1 max-tab:basis-[150px]">
            <NativeSelect name="status" defaultValue={status} aria-label={t('list.statusFilter')}>
              <NativeSelectOption value="">
                {t('list.statusFilter')}: {t('list.all')}
              </NativeSelectOption>
              {CLINIC_STATUSES.map((s) => (
                <NativeSelectOption key={s} value={s}>
                  {t(`statusOne.${s}`)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <Button type="submit" variant="outline" className="max-tab:w-full">
            {t('list.apply')}
          </Button>
        </form>
      </div>

      {clinics.length === 0 ? (
        <p className="border-t p-6 text-center text-muted-foreground">{t('list.empty')}</p>
      ) : (
        <div className="border-t">
          <Table className="table-cards" data-testid="clinics-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t('list.name')}</TableHead>
                <TableHead>{t('list.country')}</TableHead>
                <TableHead>{t('list.members')}</TableHead>
                <TableHead>{t('list.statusCol')}</TableHead>
                <TableHead data-actions>
                  <span className="sr-only">{t('list.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clinics.map((c) => (
                <TableRow key={c.id} data-testid={`clinic-row-${c.slug}`}>
                  <TableCell data-label={t('list.name')} className="whitespace-normal">
                    <div className="min-w-0">
                      <p className="font-bold break-words text-ink">{c.name}</p>
                      <p className="text-xs break-all text-muted-foreground">
                        {c.slug} · {t('list.since', { date: since(c.created_at) })}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell data-label={t('list.country')}>
                    <span>
                      {t(`countries.${c.country}`)} · {CURRENCY_SYMBOL[c.currency]}
                    </span>
                  </TableCell>
                  <TableCell data-label={t('list.members')}>
                    <span>{c.members}</span>
                  </TableCell>
                  <TableCell data-label={t('list.statusCol')}>
                    <Badge variant={CLINIC_STATUS_BADGE[c.status]}>
                      {t(`statusOne.${c.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell data-actions data-label={t('list.actions')} className="text-right">
                    <Button asChild variant="outline">
                      <Link href={`/admin/clinics/${c.id}`}>{t('list.open')}</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  )
}

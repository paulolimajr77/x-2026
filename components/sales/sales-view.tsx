'use client'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
// Vendas (doc 12 §6/§51). Cabeçalho com "Nova venda" e "Ver planos acabando", cartões-filtro e
// seletor de mês, busca por paciente, abas de pacotes e planos, tabela e o painel da venda.
// A clínica vem do desenho do servidor (ClinicScope); nenhum parâmetro escolhe clínica.
import { Plus, Search, ShoppingBag } from 'lucide-react'
import Form from 'next/form'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { MoreMenu } from '@/components/layout/MoreMenu'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { Money } from '@/components/finance/shared'
import type { SaleOptions } from '@/lib/sales/read'
import { filterSales, salesHref, splitByKind, type SalesParams } from '@/lib/sales/list-view'
import { NewSalePanel } from './new-sale-panel'
import { SalePanel } from './sale-panel'
import { SalesTable, type SalesRow } from './sales-table'
import { monthTitle, SummaryCards, type SalesSummary } from './summary-cards'

export type { SalesRow } from './sales-table'

export function SalesView({
  sales,
  truncated,
  summary,
  state,
  today,
  timezone,
  showMoney,
  canEdit,
  canCancel,
  options,
  scheduleOptions = null,
  money: format,
}: {
  sales: SalesRow[]
  /** O banco devolveu o teto de linhas: o mês tem mais vendas do que a lista mostra. */
  truncated: boolean
  summary: SalesSummary
  state: SalesParams
  today: string
  timezone: string
  showMoney: boolean
  canEdit: boolean
  canCancel: boolean
  /** Nulo = quem vê a lista não registra vendas. */
  options: SaleOptions | null
  scheduleOptions?: ScheduleOptions | null
  money: Money
}) {
  const t = useTranslations('sales.list')
  const ts = useTranslations('sales')
  const router = useRouter()
  const [creating, setCreating] = useState(false)
  const [registered, setRegistered] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  // A linha aberta vem sempre da lista atual: depois de salvar e atualizar, o painel mostra o novo.
  const openSale = sales.find((row) => row.saleId === openId) ?? null

  const { packages, plans } = splitByKind(sales)
  const ofKind = state.kind === 'package' ? packages : state.kind === 'plan' ? plans : sales
  const rows = filterSales(ofKind, state.card)
  const searching = state.q !== ''
  const filtering = state.card !== 'sold' || state.kind !== 'all'
  const monthLabel = monthTitle(state.month, format.locale)

  const newButton = options ? (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {ts('new')}
    </Button>
  ) : null
  const headerMenu = [
    {
      key: 'ending',
      label: t('ending.menuLabel'),
      description: t('ending.menuDescription'),
      href: '/vendas/acabando',
    },
  ]

  return (
    <>
      <PageHeader
        breadcrumb={ts('breadcrumb')}
        title={ts('title')}
        subtitle={ts('subtitle')}
        actions={
          <>
            {newButton}
            <MoreMenu items={headerMenu} />
          </>
        }
      />

      {registered ? (
        <Alert variant="ok" className="mb-4" data-testid="sale-registered">
          {ts('registered')}
        </Alert>
      ) : null}

      {truncated ? (
        <Alert variant="warn" className="mb-4" data-testid="sales-truncated">
          {t('truncated')}
        </Alert>
      ) : null}

      <SummaryCards
        state={state}
        today={today}
        summary={summary}
        showMoney={showMoney}
        format={format}
      />

      <Card className="gap-0 py-0 max-tab:py-0">
        <Form
          action="/vendas"
          role="search"
          className="flex flex-wrap items-center gap-2.5 border-b px-[18px] py-4 max-tab:px-3.5"
        >
          <input type="hidden" name="mes" value={state.month} />
          {state.card === 'sold' ? null : <input type="hidden" name="cartao" value={state.card} />}
          {state.kind === 'all' ? null : <input type="hidden" name="tipo" value={state.kind} />}
          <div className="relative min-w-0 flex-1 basis-56 max-tab:basis-full">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              key={state.q}
              type="search"
              name="q"
              defaultValue={state.q}
              maxLength={80}
              aria-label={t('search.label')}
              placeholder={t('search.placeholder')}
              className="pl-9"
            />
          </div>
          <Button type="submit" variant="outline">
            {t('search.submit')}
          </Button>
          {searching ? (
            <Button asChild variant="link" className="max-desk:min-h-11">
              <Link href={salesHref({ ...state, q: '' })}>{t('search.clear')}</Link>
            </Button>
          ) : null}
        </Form>

        {rows.length === 0 ? (
          <div className="p-3.5">
            <EmptyState
              title={
                searching
                  ? t('empty.noResultsTitle')
                  : filtering
                    ? t('empty.filteredTitle')
                    : t('empty.noSalesTitle', { month: monthLabel })
              }
              description={
                searching
                  ? t('empty.noResultsDescription')
                  : filtering
                    ? t('empty.filteredDescription')
                    : t('empty.noSalesDescription')
              }
              icon={searching || filtering ? <Search /> : <ShoppingBag />}
              action={
                searching || filtering ? (
                  <Button asChild>
                    <Link
                      href={salesHref({
                        ...state,
                        card: 'sold',
                        kind: 'all',
                        q: '',
                      })}
                    >
                      {t('empty.seeAll')}
                    </Link>
                  </Button>
                ) : options ? (
                  <Button type="button" onClick={() => setCreating(true)}>
                    {ts('new')}
                  </Button>
                ) : null
              }
            />
          </div>
        ) : (
          <SalesTable
            rows={rows}
            state={state}
            showMoney={showMoney}
            format={format}
            onOpen={(row) => setOpenId(row.saleId)}
          />
        )}
      </Card>

      {creating && options ? (
        <NewSalePanel
          options={options}
          onClose={() => setCreating(false)}
          onRegistered={() => {
            setRegistered(true)
            router.refresh()
          }}
        />
      ) : null}

      {openSale ? (
        <SalePanel
          key={openSale.saleId}
          sale={openSale}
          timezone={timezone}
          showMoney={showMoney}
          format={format}
          canEdit={canEdit}
          canCancel={canCancel}
          canRenew={options !== null}
          scheduleOptions={scheduleOptions}
          onClose={() => setOpenId(null)}
          onSaved={() => router.refresh()}
          onCancelled={() => {
            setOpenId(null)
            router.refresh()
          }}
        />
      ) : null}
    </>
  )
}

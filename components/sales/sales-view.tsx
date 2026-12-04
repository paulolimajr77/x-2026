'use client'
// Vendas (doc 12 §4c). Nesta tarefa só o cabeçalho, o botão "Nova venda" e o estado vazio; a
// lista de vendas e o cancelamento são da tarefa 1.20.
import { Plus, ShoppingBag } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { SaleOptions } from '@/lib/sales/read'
import { NewSalePanel } from './new-sale-panel'

export function SalesView({ options }: { options: SaleOptions | null }) {
  const t = useTranslations('sales')
  const [creating, setCreating] = useState(false)
  const [registered, setRegistered] = useState(false)

  const newButton = options ? (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t('new')}
    </Button>
  ) : null

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={newButton}
      />
      {registered ? (
        <Alert variant="ok" className="mb-4" data-testid="sale-registered">
          {t('registered')}
        </Alert>
      ) : null}
      <EmptyState
        title={t('empty.title')}
        description={options ? t('empty.description') : undefined}
        icon={<ShoppingBag />}
        action={
          options ? (
            <Button type="button" onClick={() => setCreating(true)}>
              {t('new')}
            </Button>
          ) : null
        }
      />
      {creating && options ? (
        <NewSalePanel
          options={options}
          onClose={() => setCreating(false)}
          onRegistered={() => setRegistered(true)}
        />
      ) : null}
    </>
  )
}

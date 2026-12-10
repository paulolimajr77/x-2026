'use client'
// "Renovar plano" (1.42): abre a Nova venda já no plano, com o paciente, o serviço, a mesma
// duração (se ainda oferecida) e o início no dia seguinte ao fim. Pede as opções só ao clicar.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { getPlanRenewal } from '@/lib/sales/actions'
import type { PatientLabel } from '@/lib/patients/schema'
import type { SaleOptions } from '@/lib/sales/read'
import type { PlanRenewal } from '@/lib/sales/renew'
import { NewSalePanel } from './new-sale-panel'

type Opened = { options: SaleOptions; serviceId: string; renewal: PlanRenewal }

export function RenewPlanButton({
  saleId,
  patient,
  size,
}: {
  saleId: string
  patient: PatientLabel
  size?: 'sm'
}) {
  const t = useTranslations('sales')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const [opened, setOpened] = useState<Opened | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const open = () =>
    start(async () => {
      setError(null)
      try {
        const result = await getPlanRenewal(clinic, saleId)
        if (result.ok && result.options && result.serviceId && result.renewal) {
          setOpened({
            options: result.options,
            serviceId: result.serviceId,
            renewal: result.renewal,
          })
        } else {
          setError(
            result.error && t.has(`errors.${result.error}` as never)
              ? `errors.${result.error}`
              : 'errors.generic',
          )
        }
      } catch {
        setError('errors.generic')
      }
    })

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        disabled={pending}
        onClick={open}
        data-testid="renew-plan"
      >
        {t('panel.renew')}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {t(error as never)}
        </p>
      ) : null}
      {opened ? (
        <NewSalePanel
          options={opened.options}
          patient={patient}
          serviceId={opened.serviceId}
          renewal={opened.renewal}
          onClose={() => setOpened(null)}
          onRegistered={() => router.refresh()}
        />
      ) : null}
    </>
  )
}

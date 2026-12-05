'use client'
// O que as peças do painel do atendimento compartilham.
import { useTranslations } from 'next-intl'
import { useCallback } from 'react'
import { fullDay } from '@/components/finance/shared'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { clockTime } from '@/lib/agenda/view'

/** Chave de erro do servidor como texto (as mesmas de agenda.schedule.errors). */
export function usePanelError() {
  const t = useTranslations('agenda.schedule.errors')
  return useCallback(
    (code: string | null | undefined) =>
      code ? (t.has(code as never) ? t(code as never) : t('generic')) : null,
    [t],
  )
}

export const endTime = (detail: Pick<AppointmentDetail, 'time' | 'durationMin'>) =>
  clockTime(
    Number(detail.time.slice(0, 2)) * 60 + Number(detail.time.slice(3)) + detail.durationMin,
  )

export const dayText = (detail: Pick<AppointmentDetail, 'date' | 'money'>) =>
  fullDay(detail.date, detail.money.locale)

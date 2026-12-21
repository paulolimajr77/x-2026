'use client'
// Desempenho › Execuções e Propostas (o Deskcomm tem as três seções): ainda sem tela aqui, aparecem
// como "Em breve" com o motivo, para o nome da aba bater com o que ela mostra (2.13 P6b).
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { Help, SoonTag } from './full/parts'

const SECTIONS = ['runs', 'proposals'] as const

export function PerformanceSoon() {
  const t = useTranslations('agents.history')
  return (
    <>
      {SECTIONS.map((key) => (
        <section key={key} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <h2 className="text-lg font-bold text-ink">{t(`${key}Title`)}</h2>
            <Help label={t(`${key}Title`)} text={t(`${key}Soon`)} />
            <SoonTag />
          </div>
          <Card className="p-5 text-sm text-muted-foreground">{t(`${key}Text`)}</Card>
        </section>
      ))}
    </>
  )
}

'use client'
// Aniversários do mês (1.22): ativos que fazem anos no mês da clínica. Com telefone, o botão abre
// o WhatsApp com a mensagem pronta (waLink); sem telefone, leva à ficha do paciente.
import { MessageCircleIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { initials } from '@/lib/display-name'
import { waLink } from '@/lib/finance/wa-link'
import type { HomeBirthday } from '@/lib/home/overview'

export function BirthdaysCard({
  birthdays,
  todayDay,
}: {
  birthdays: HomeBirthday[]
  /** Dia de hoje no fuso da clínica (1–31). */
  todayDay: number
}) {
  const t = useTranslations('home.birthdays')

  return (
    <Card className="min-w-0 gap-0 py-0 max-tab:py-0" data-testid="birthdays-card">
      <div className="px-5 pt-[18px] max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
      </div>
      <CardContent className="pt-2 pb-[18px] max-tab:px-3.5">
        {birthdays.length === 0 ? (
          <div className="flex flex-col gap-3 py-1">
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
            <Button asChild variant="outline" size="sm" className="self-start">
              <Link href="/pacientes">{t('seePatients')}</Link>
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col">
            {birthdays.map((person) => {
              const when = person.day === todayDay ? t('today') : t('day', { day: person.day })
              return (
                <li
                  key={person.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t py-2.5 first:border-t-0"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar size="sm" aria-hidden="true">
                      <AvatarFallback>{initials(person.name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{person.name}</p>
                      <p className="text-xs text-muted-foreground">{when}</p>
                    </div>
                  </div>
                  {person.phone_e164 ? (
                    <Button asChild variant="outline" size="sm">
                      <a
                        href={waLink(
                          person.phone_e164,
                          t('message', { name: person.name.split(' ')[0] }),
                        )}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <MessageCircleIcon aria-hidden="true" />
                        {t('send')}
                      </a>
                    </Button>
                  ) : (
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/pacientes/${person.id}`}>{t('openPatient')}</Link>
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

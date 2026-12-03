'use client'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { createContext, useContext } from 'react'
import type { DayButton } from 'react-day-picker'
import { pt, ptBR } from 'react-day-picker/locale'
import { Button } from '@/components/ui/button'
import { Calendar, CalendarDayButton } from '@/components/ui/calendar'
import { Card } from '@/components/ui/card'
import type { AgendaMiniDay } from '@/lib/agenda/read'
import type { AgendaView } from '@/lib/agenda/range'
import { agendaHref, monthShift, type DateNames } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'

// O calendário trabalha com datas do aparelho montadas das partes do dia civil: nenhum fuso muda
// o número do dia.
const toDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const toDay = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')

type Marks = {
  locale: typeof pt
  byDate: ReadonlyMap<string, AgendaMiniDay>
  anchor: string
  today: string
  label: (day: string) => string
}
const MiniContext = createContext<Marks | null>(null)

function MiniDay({ className, ...props }: React.ComponentProps<typeof DayButton>) {
  const marks = useContext(MiniContext)!
  const date = toDay(props.day.date)
  const info = marks.byDate.get(date)
  const isToday = date === marks.today
  const count = info?.count ?? 0
  return (
    <CalendarDayButton
      {...props}
      // Sem o idioma, o servidor e o navegador formatam a data cada um do seu jeito.
      locale={marks.locale}
      aria-label={marks.label(date)}
      aria-current={date === marks.anchor ? 'date' : undefined}
      data-date={date}
      data-holiday={info?.holiday ? 'true' : undefined}
      data-closed={info?.closed ? 'true' : undefined}
      data-marked={count > 0 ? 'true' : undefined}
      className={cn(
        className,
        'aspect-auto h-[30px] max-desk:h-11 min-w-0 rounded-lg pb-1 text-[0.86em]',
        info?.closed && 'text-muted-foreground opacity-60',
        info?.holiday && 'bg-danger-soft font-extrabold text-danger opacity-100 hover:text-danger',
        date === marks.anchor && !isToday && 'ring-2 ring-brand ring-inset',
        isToday &&
          'bg-primary font-extrabold text-primary-foreground opacity-100 hover:bg-primary-hover hover:text-primary-foreground dark:hover:text-primary-foreground',
        count > 0 &&
          'after:absolute after:bottom-0.5 after:left-1/2 after:-ml-0.5 after:size-1 after:rounded-full after:bg-brand',
        count > 0 && isToday && 'after:bg-primary-foreground',
      )}
    />
  )
}

/**
 * Calendário do mês ao lado da grade: ponto nos dias com atendimento, feriado em vermelho, dia
 * fechado esmaecido. As setas só trocam o mês mostrado; tocar num dia leva a grade até ele.
 */
export function MiniCalendar({
  days,
  month,
  anchor,
  today,
  view,
  names,
}: {
  days: AgendaMiniDay[]
  month: string
  anchor: string
  today: string
  view: AgendaView
  names: DateNames
}) {
  const t = useTranslations('agenda')
  const router = useRouter()
  const locale = useLocale() === 'pt-BR' ? ptBR : pt
  const monthName = names.monthsLong[Number(month.slice(5, 7)) - 1]
  const byDate = new Map(days.map((d) => [d.date, d]))
  const holidays = days.filter((d) => d.holiday).map((d) => String(Number(d.date.slice(8, 10))))
  const list =
    holidays.length > 1
      ? t('mini.listAnd', { first: holidays.slice(0, -1).join(', '), last: holidays.at(-1)! })
      : holidays[0]

  const label = (day: string) => {
    const info = byDate.get(day)
    return [
      `${Number(day.slice(8, 10))} ${monthName}`,
      day === today ? t('mini.today') : null,
      info?.holiday ? t('holidayNamed', { name: info.holiday }) : null,
      info?.closed && !info.holiday ? t('clinicClosed') : null,
      t('count', { count: info?.count ?? 0 }),
    ]
      .filter(Boolean)
      .join(', ')
  }

  return (
    <Card className="gap-2 px-5" data-testid="mini-calendar">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-[1.1em] font-semibold" data-testid="mini-month">
          {monthName} {month.slice(0, 4)}
        </h2>
        <div className="flex gap-0.5">
          {([-1, 1] as const).map((direction) => (
            <Button key={direction} asChild variant="ghost" size="icon">
              <Link
                href={agendaHref(view, anchor, monthShift(month, direction))}
                scroll={false}
                aria-label={t(direction < 0 ? 'mini.previousMonth' : 'mini.nextMonth')}
              >
                {direction < 0 ? (
                  <ChevronLeftIcon aria-hidden="true" />
                ) : (
                  <ChevronRightIcon aria-hidden="true" />
                )}
              </Link>
            </Button>
          ))}
        </div>
      </div>
      <MiniContext.Provider value={{ locale, byDate, anchor, today, label }}>
        <Calendar
          month={toDate(`${month}-01`)}
          today={toDate(today)}
          locale={locale}
          weekStartsOn={1}
          showOutsideDays={false}
          hideNavigation
          onDayClick={(date) => router.push(agendaHref(view, toDay(date)), { scroll: false })}
          className="w-full bg-transparent p-0"
          classNames={{
            root: 'w-full',
            months: 'w-full',
            month: 'flex w-full flex-col',
            month_caption: 'sr-only',
            weekdays: 'flex gap-0.5',
            weekday: 'flex-1 py-1 text-[0.86em] font-bold text-muted-foreground',
            week: 'mt-0.5 flex w-full gap-0.5',
            day: 'relative min-w-0 flex-1 p-0 text-center',
            today: '',
          }}
          formatters={{
            formatWeekdayName: (date) => names.weekdays[(date.getDay() + 6) % 7].charAt(0),
          }}
          components={{ DayButton: MiniDay }}
        />
      </MiniContext.Provider>
      {holidays.length > 0 ? (
        <p className="text-xs text-muted-foreground">{t('mini.holidays', { days: list })}</p>
      ) : null}
    </Card>
  )
}

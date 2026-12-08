// Impressão da venda (tarefa 1.29, menu "…" do painel da venda): dados, parcelas, atendimentos e
// ajustes. Valores só com sales.finance_view; o nome do paciente segue o alcance de quem imprime
// (public.patient_labels). A impressão é registrada antes de mostrar (public.record_print).
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { PrintLayout, PrintTable } from '@/components/print/print-layout'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { formatMoney } from '@/lib/money'
import { readPrintClinic } from '@/lib/print/clinic'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function readSale(id: string) {
  if (!UUID_RE.test(id)) return null
  const org = await getActiveOrg()
  if (!org) return null
  const grants = await getMyPermissions()
  if (!grants.has('sales.view')) return null
  const db = await createSupabaseServerClient()
  if (!db) return null
  const sale = await db
    .from('sales')
    .select('id, patient_id, kind, quantity, sold_on, service:services(name)')
    .eq('id', id)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (sale.error || !sale.data) return null
  const service = (sale.data.service as unknown as { name: string } | null)?.name ?? null
  return { org, grants, db, sale: { data: sale.data }, service }
}

function sheetTitle(
  t: Awaited<ReturnType<typeof getTranslations<'sales'>>>,
  service: string | null,
) {
  return service ? t('list.panel.sheetTitle', { service }) : t('list.panel.title')
}

// Título da aba e do PDF salvo: o nome do documento, não o do botão ("Imprimir").
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const found = await readSale(id)
  if (!found) return {}
  return { title: sheetTitle(await getTranslations('sales'), found.service) }
}

export default async function PrintSale({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const found = await readSale(id)
  if (!found) notFound()
  const { org, grants, db, sale } = found

  const logged = await db.rpc('record_print', { p_org: org.id, p_what: 'sale', p_id: id })
  if (logged.error) notFound()

  const seesMoney = grants.has('sales.finance_view')
  const [labels, installments, appointments, status, amounts] = await Promise.all([
    db.rpc('patient_labels', { p_org: org.id, p_ids: [sale.data.patient_id] }),
    db.rpc('sale_installments', { p_org: org.id, p_sale_id: id }),
    db
      .from('appointments')
      .select('starts_at, status')
      .eq('organization_id', org.id)
      .eq('sale_id', id)
      .order('starts_at'),
    db.rpc('sales_month', { p_org: org.id, p_month: sale.data.sold_on }),
    // O total não sai da tabela para a sessão: só pela função, com sales.finance_view (1.32-J3).
    seesMoney ? db.rpc('sale_amounts', { p_org: org.id, p_sale_id: id }) : Promise.resolve(null),
  ])
  const failure = installments.error ?? appointments.error ?? status.error ?? amounts?.error
  if (failure) throw new Error(`Impressão da venda: ${failure.message}`)

  const t = await getTranslations('sales')
  const ta = await getTranslations('agenda')
  const tf = await getTranslations('finance')
  const tp = await getTranslations('patients')
  const dateTime = new Intl.DateTimeFormat(org.locale, {
    timeZone: org.timezone,
    dateStyle: 'short',
    timeStyle: 'short',
  })
  const dayFormat = new Intl.DateTimeFormat(org.locale, { timeZone: 'UTC', dateStyle: 'short' })
  const day = (value: string) => dayFormat.format(new Date(`${value}T00:00:00Z`))
  const money = (cents: number) => formatMoney(cents, org.currency, org.locale)

  const patientName =
    ((labels.data ?? []) as { full_name: string }[])[0]?.full_name ?? t('list.restrictedPatient')
  const listed = (
    (status.data ?? []) as { sale_id: string; status: string; remaining: number }[]
  ).find((s) => s.sale_id === id)
  const appts = (appointments.data ?? []) as { starts_at: string; status: string }[]
  const facts: [string, string][] = [
    [t('list.panel.patient'), patientName],
    [t('list.panel.kind'), t(`panel.kinds.${sale.data.kind}` as never)],
    [t('list.panel.quantity'), String(sale.data.quantity)],
    [t('list.panel.soldOn'), day(sale.data.sold_on as string)],
  ]
  if (listed) {
    facts.push([
      t('list.panel.remaining'),
      t('list.remaining', { remaining: listed.remaining, total: sale.data.quantity }),
    ])
    facts.push([t('list.table.status'), t(`list.status.${listed.status}` as never)])
  }
  const total = ((amounts?.data ?? []) as { total_cents: number }[])[0]?.total_cents
  if (total !== undefined) facts.push([t('list.panel.total'), money(Number(total))])

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4 print:p-0">
      <PrintLayout
        clinic={await readPrintClinic(db, org)}
        title={sheetTitle(t, found.service)}
        subtitle={null}
        printLabel={tp('record.printNow')}
        printedAt={tp('record.printedAt', { when: dateTime.format(new Date()) })}
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-bold">{t('list.panel.tabs.payments')}</h2>
          <PrintTable
            heads={[t('list.panel.tabs.payments'), tf('entry.due'), tf('entry.amount')]}
            rows={(
              (installments.data ?? []) as {
                n: number
                count: number
                state: string
                amount_cents: number | null
                due_date: string | null
              }[]
            ).map((i) => [
              `${tf('sale.installment', { n: i.n, count: i.count })} · ${tf(`sale.states.${i.state}` as never)}`,
              i.due_date ? day(i.due_date) : '—',
              i.amount_cents === null ? '—' : money(Number(i.amount_cents)),
            ])}
          />
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-bold">{t('list.panel.tabs.appointments')}</h2>
          {appts.length === 0 ? (
            <p className="text-sm">{t('list.panel.appointmentsEmpty')}</p>
          ) : (
            <PrintTable
              heads={[tp('record.colDate'), tp('record.colStatus')]}
              rows={appts.map((a) => [
                dateTime.format(new Date(a.starts_at)),
                ta(`status.${a.status}` as never),
              ])}
            />
          )}
        </section>
      </PrintLayout>
    </main>
  )
}

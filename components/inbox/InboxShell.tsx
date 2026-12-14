'use client'
// Caixa de entrada: a lista fica de pé enquanto a conversa muda (layout da rota). A cada 5 s
// pergunta o que mudou; havendo novidade, relê a lista e a conversa aberta.
import { useRouter, useSelectedLayoutSegment } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { loadInbox, pollInbox } from '@/lib/inbox/actions'
import { loadPages } from '@/lib/inbox/merge'
import {
  INBOX_PAGE,
  type InboxChannel,
  type InboxCounts,
  type InboxQuery,
  type InboxRow,
} from '@/lib/inbox/types'
import { cn } from '@/lib/utils'
import { ConversationList } from './ConversationList'

const POLL_MS = 5000
const SEARCH_MS = 300
// A pergunta seguinte recua um pouco: o que foi gravado durante a anterior não se perde.
const OVERLAP_MS = 10_000

const ReloadList = createContext<() => void>(() => {})

/** Para quem muda o que a lista mostra sem chegar mensagem (ex.: cadastrar o paciente). */
export const useInboxReload = () => useContext(ReloadList)

export function InboxShell({
  initialRows,
  initialCounts,
  loadedAt,
  channels,
  timezone,
  children,
}: {
  initialRows: InboxRow[]
  initialCounts: InboxCounts
  loadedAt: string
  channels: InboxChannel[]
  timezone: string
  children: React.ReactNode
}) {
  const t = useTranslations('inbox')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const open = useSelectedLayoutSegment()
  const [query, setQuery] = useState<InboxQuery>({ filter: 'all', channelId: null, search: '' })
  const [rows, setRows] = useState(initialRows)
  const [counts, setCounts] = useState(initialCounts)
  const [more, setMore] = useState(initialRows.length === INBOX_PAGE)
  const [error, setError] = useState<string | null>(null)
  // Resposta atrasada de um filtro anterior não entra.
  const version = useRef(0)
  const queryRef = useRef(query)
  const since = useRef(new Date(Date.parse(loadedAt) - OVERLAP_MS).toISOString())
  const seen = useRef(new Map<string, string>())

  // Quantas linhas a tela mostra: a releitura cobre todas, para nenhuma sumir.
  const shown = useRef(rows.length)
  useEffect(() => {
    shown.current = rows.length
  }, [rows])

  /** `keep` = linhas a reler (0 = filtro novo, só a 1ª página). false = tente de novo depois. */
  const reload = useCallback(
    async (keep: number) => {
      const mine = keep ? version.current : ++version.current
      let latest: InboxCounts | null = null
      let failure = 'generic'
      const res = await loadPages(
        async (before) => {
          const page = await loadInbox(clinic, queryRef.current, before)
          if (!page.ok) {
            failure = page.error
            return null
          }
          latest ??= page.counts
          return page.rows
        },
        keep,
        INBOX_PAGE,
      )
      // Outro filtro já pediu a sua própria leitura.
      if (mine !== version.current) return true
      if (!res || !latest) {
        setError(failure)
        return false
      }
      setError(null)
      setRows(res.rows)
      setMore(res.more)
      setCounts(latest)
      return true
    },
    [clinic],
  )

  const reloadShown = useCallback(
    () => void reload(Math.max(shown.current, 1)).catch(() => setError('generic')),
    [reload],
  )

  const typed = useRef(false)
  useEffect(() => {
    queryRef.current = query
    // A primeira leitura veio do servidor.
    if (!typed.current) return
    const timer = setTimeout(() => void reload(0).catch(() => setError('generic')), SEARCH_MS)
    return () => clearTimeout(timer)
  }, [query, reload])

  useEffect(() => {
    let busy = false
    const tick = async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        const res = await pollInbox(clinic, since.current)
        if (!res.ok) return setError(res.error)
        setError(null)
        const news = res.changed.filter((c) => seen.current.get(c.id) !== c.at)
        // Só dá por vista a novidade depois de relida: falhou, a próxima volta a traz de novo.
        if (news.length > 0) {
          if (!(await reload(Math.max(shown.current, 1)))) return
          router.refresh()
        }
        for (const c of res.changed) seen.current.set(c.id, c.at)
        since.current = new Date(Date.parse(res.serverNow) - OVERLAP_MS).toISOString()
      } catch {
        // Rede fora: a próxima volta tenta de novo.
      } finally {
        busy = false
      }
    }
    const timer = setInterval(() => void tick(), POLL_MS)
    return () => clearInterval(timer)
  }, [clinic, reload, router])

  const loadMore = async () => {
    const mine = version.current
    try {
      const res = await loadInbox(clinic, query, rows.at(-1)?.last_message_at ?? null)
      if (mine !== version.current) return
      if (!res.ok) return setError(res.error)
      setRows((current) => [
        ...current,
        ...res.rows.filter((r) => !current.some((c) => c.id === r.id)),
      ])
      setMore(res.rows.length === INBOX_PAGE)
    } catch {
      setError('generic')
    }
  }

  return (
    <main className="relative min-h-[480px] min-w-0 flex-1">
      <div className="absolute inset-0 flex">
        <div
          className={cn(
            'flex w-[360px] min-w-0 shrink-0 flex-col border-r bg-card max-tab:w-full max-tab:border-r-0',
            open && 'max-tab:hidden',
          )}
        >
          {error ? (
            <p role="alert" className="border-b bg-danger-soft px-4 py-2 text-sm text-danger">
              {t(`errors.${error}` as never)}
            </p>
          ) : null}
          <ConversationList
            rows={rows}
            counts={counts}
            channels={channels}
            timezone={timezone}
            query={query}
            openId={open}
            onQuery={(next) => {
              typed.current = true
              setQuery(next)
            }}
            onMore={more ? loadMore : null}
          />
        </div>
        <div className={cn('flex min-w-0 flex-1', !open && 'max-tab:hidden')}>
          <ReloadList value={reloadShown}>{children}</ReloadList>
        </div>
      </div>
    </main>
  )
}

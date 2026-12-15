'use client'
// Caixa de entrada: a lista fica de pé enquanto a conversa muda (layout da rota). O que muda chega
// pelo Realtime; o que o evento não responde é relido do servidor, e a cada 45 s há uma conferência.
import { useRouter, useSelectedLayoutSegment } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { useConversationsRealtime } from '@/hooks/inbox/useConversationsRealtime'
import { usePauseClock } from '@/hooks/inbox/usePauseClock'
import { useReloader } from '@/hooks/inbox/useReloader'
import { loadInbox, pollInbox } from '@/lib/inbox/actions'
import { loadPages } from '@/lib/inbox/merge'
import { applyConversationEvent } from '@/lib/inbox/realtime-list'
import {
  INBOX_PAGE,
  type InboxChannel,
  type InboxCounts,
  type InboxFilter,
  type InboxQuery,
  type InboxRow,
} from '@/lib/inbox/types'
import { closeRealtime } from '@/lib/supabase/browser'
import { cn } from '@/lib/utils'
import { ConversationList } from './ConversationList'

const SEARCH_MS = 300
// Selo do menu e cabeçalho são desenhados no servidor: uma releitura por rajada.
const SERVER_REFRESH_MS = 10_000
// A pergunta seguinte recua um pouco: o que foi gravado durante a anterior não se perde.
const OVERLAP_MS = 10_000

/** O que caracteriza a lista: mudou sem o canal avisar, o canal perdeu. */
const signature = (rows: InboxRow[]) =>
  `${rows.length}:${rows.reduce((max, r) => (r.last_message_at > max ? r.last_message_at : max), '')}`

const ReloadList = createContext<() => void>(() => {})

/** Para quem muda o que a lista mostra sem chegar mensagem (ex.: cadastrar o paciente). */
export const useInboxReload = () => useContext(ReloadList)

export function InboxShell({
  initialRows,
  initialCounts,
  loadedAt,
  channels,
  timezone,
  ai,
  initialFilter,
  children,
}: {
  initialRows: InboxRow[]
  initialCounts: InboxCounts
  loadedAt: string
  channels: InboxChannel[]
  timezone: string
  /** Módulo de IA ligado. */
  ai: boolean
  initialFilter: InboxFilter
  children: React.ReactNode
}) {
  const t = useTranslations('inbox')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const open = useSelectedLayoutSegment()
  const [query, setQuery] = useState<InboxQuery>({
    filter: initialFilter,
    channelId: null,
    search: '',
  })
  const [rows, setRows] = useState(initialRows)
  const [counts, setCounts] = useState(initialCounts)
  const [more, setMore] = useState(initialRows.length === INBOX_PAGE)
  const [error, setError] = useState<string | null>(null)
  // Resposta atrasada de um filtro anterior não entra.
  const version = useRef(0)
  const queryRef = useRef(query)
  const since = useRef(new Date(Date.parse(loadedAt) - OVERLAP_MS).toISOString())
  const seen = useRef(new Map<string, string>())

  // As linhas na tela, para o evento e a releitura lerem sem esperar o próximo desenho.
  const rowsRef = useRef(rows)
  useEffect(() => {
    rowsRef.current = rows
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
      rowsRef.current = res.rows
      setRows(res.rows)
      setMore(res.more)
      setCounts(latest)
      return true
    },
    [clinic],
  )

  const typed = useRef(false)
  useEffect(() => {
    queryRef.current = query
    // A primeira leitura veio do servidor.
    if (!typed.current) return
    const timer = setTimeout(() => void reload(0).catch(() => setError('generic')), SEARCH_MS)
    return () => clearTimeout(timer)
  }, [query, reload])

  const server = useReloader(async () => router.refresh(), SERVER_REFRESH_MS)
  const live = useConversationsRealtime(clinic, {
    apply: (payload) => {
      const next = applyConversationEvent(rowsRef.current, queryRef.current, payload)
      if (!next) return false
      rowsRef.current = next
      setRows(next)
      return true
    },
    // A releitura cobre todas as linhas que a tela mostra, para nenhuma sumir.
    reload: () =>
      reload(Math.max(rowsRef.current.length, 1)).catch(() => {
        setError('generic')
        return false
      }),
    check: async (reread) => {
      const res = await pollInbox(clinic, since.current)
      if (!res.ok) {
        setError(res.error)
        return { changed: false, failed: true }
      }
      setError(null)
      const before = signature(rowsRef.current)
      const news = res.changed.filter((c) => seen.current.get(c.id) !== c.at)
      // Só dá por vista a novidade depois de relida: falhou, a próxima volta a traz de novo.
      if (news.length > 0) {
        if (!(await reread())) return { changed: false, failed: true }
        router.refresh()
      }
      for (const c of res.changed) seen.current.set(c.id, c.at)
      since.current = new Date(Date.parse(res.serverNow) - OVERLAP_MS).toISOString()
      return { changed: signature(rowsRef.current) !== before, failed: false }
    },
    onEvent: server.request,
  })
  const { reload: reread } = live
  const reloadShown = useCallback(() => void reread(), [reread])
  // Pausa vencida: os selos redesenham; no filtro "IA pausada" a linha sai.
  const now = usePauseClock(
    rows.map((r) => r.ai_paused_until),
    () => {
      if (queryRef.current.filter === 'ai_paused') reloadShown()
    },
  )
  // Depois do canal: ao sair ou trocar de clínica, o token guardado não serve ao próximo.
  useEffect(() => () => closeRealtime(), [clinic])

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
    <main
      className="relative min-h-[480px] min-w-0 flex-1"
      data-realtime-status={live.status}
      data-refetch-divergences={live.divergences}
    >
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
            ai={ai}
            now={now}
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

'use client'
import { ChevronLeft, Users } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { useMessagesRealtime } from '@/hooks/inbox/useMessagesRealtime'
import { useReloader } from '@/hooks/inbox/useReloader'
import { formatInstant, todayIn } from '@/lib/dates'
import { loadOlderMessages, markConversationRead, retryMessage } from '@/lib/inbox/actions'
import { loadPages, mergeNewest, mergeThread } from '@/lib/inbox/merge'
import { applyMessageEvent } from '@/lib/inbox/realtime-message'
import { INBOX_PAGE, type InboxRow, type ThreadMessage } from '@/lib/inbox/types'
import { Composer } from './Composer'
import { MessageBubble } from './MessageBubble'

const NEAR_END_PX = 120
const READ_AFTER_MS = 1500
// Chegou recado com a conversa aberta: o cabeçalho (não lidas) vem do servidor.
const INBOUND_REFRESH_MS = 1500

/** Mudou a quantidade ou a última: o canal devia ter avisado. */
const signature = (list: ThreadMessage[]) => `${list.length}:${list.at(-1)?.id ?? ''}`

export function ConversationView({
  row,
  messages: fresh,
  timezone,
  canReply,
  side,
}: {
  row: InboxRow
  /** Página mais nova, como o banco devolve. */
  messages: ThreadMessage[]
  timezone: string
  canReply: boolean
  /** Cartão da ficha: ao lado no computador, em painel nas telas menores. */
  side: React.ReactNode
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const [thread, setThread] = useState(() => ({ from: fresh, all: mergeThread([], fresh) }))
  const [more, setMore] = useState(fresh.length === INBOX_PAGE)
  if (thread.from !== fresh) {
    const next = mergeNewest(thread.all, fresh, INBOX_PAGE)
    setThread({ from: fresh, all: next.all })
    if (next.reset) setMore(true)
  }
  const messages = thread.all
  const [card, setCard] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Segue o fim só quando a pessoa está perto dele; carregar antigas mantém a posição.
  const box = useRef<HTMLDivElement>(null)
  const nearEnd = useRef(true)
  const fromBottom = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (fromBottom.current !== null) el.scrollTop = el.scrollHeight - fromBottom.current
    else if (nearEnd.current) el.scrollTop = el.scrollHeight
    fromBottom.current = null
  }, [messages])

  const unread = row.unread_count
  // Lida só até a última mensagem que a tela mostrou.
  const seen = messages.at(-1)?.created_at ?? null
  useEffect(() => {
    if (unread === 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      clearTimeout(timer)
      if (document.hidden) return
      timer = setTimeout(async () => {
        const res = await markConversationRead(clinic, row.id, seen)
        if (res.ok) router.refresh()
      }, READ_AFTER_MS)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [unread, seen, row.id, clinic, router])

  const older = async () => {
    const res = await loadOlderMessages(clinic, row.id, messages[0].created_at).catch(() => null)
    if (!res) return setError('generic')
    if (!res.ok) return setError(res.error)
    const el = box.current
    fromBottom.current = el ? el.scrollHeight - el.scrollTop : null
    setThread((s) => ({ from: s.from, all: mergeThread(s.all, res.messages) }))
    setMore(res.messages.length === INBOX_PAGE)
  }

  // O fio na tela, para o evento e a releitura lerem sem esperar o próximo desenho.
  const shown = useRef(messages)
  useEffect(() => {
    shown.current = messages
  }, [messages])

  const header = useReloader(async () => router.refresh(), INBOUND_REFRESH_MS)
  const live = useMessagesRealtime(row.id, {
    apply: (event) => {
      setThread((s) => ({ from: s.from, all: applyMessageEvent(s.all, event).thread }))
      return applyMessageEvent(shown.current, event).reload
    },
    // Relê tudo o que a tela carregou, não só a página mais nova.
    reread: async () => {
      const before = signature(shown.current)
      let failure = 'generic'
      const res = await loadPages(
        async (cursor) => {
          const page = await loadOlderMessages(clinic, row.id, cursor)
          if (!page.ok) {
            failure = page.error
            return null
          }
          return page.messages
        },
        shown.current.length,
        INBOX_PAGE,
        (m) => m.created_at,
      )
      if (!res) {
        setError(failure)
        return { changed: false, failed: true }
      }
      // Chegaram mais mensagens do que a tela tinha: há um buraco, recomeça do que veio.
      const gap = res.more ? res.rows.length : res.rows.length + 1
      const next = mergeNewest(shown.current, res.rows, gap)
      if (next.reset) setMore(true)
      setThread((s) => ({ from: s.from, all: mergeNewest(s.all, res.rows, gap).all }))
      return { changed: signature(next.all) !== before, failed: false }
    },
    onInbound: header.request,
  })

  const retry = async (messageId: string) => {
    // Se o evento do novo envio chegar antes desta resposta, vale o do canal.
    const clicked = shown.current.find((m) => m.id === messageId)
    const res = await retryMessage(clinic, messageId).catch(() => null)
    if (!res?.ok) {
      setError(res ? res.error : 'generic')
      return false
    }
    setError(null)
    // Canal fora do ar: o balão sai de "Não enviada" já.
    setThread((s) => ({
      from: s.from,
      all: s.all.map((m) => (m === clicked ? { ...m, status: 'queued', error_code: '' } : m)),
    }))
    router.refresh()
    return true
  }

  const today = todayIn(timezone)
  const dayOf = (at: string) => todayIn(timezone, new Date(at))

  return (
    <div className="flex min-w-0 flex-1">
      <section
        aria-label={row.shown_name}
        className="flex min-w-0 flex-1 flex-col bg-background"
        data-testid="conversation"
        data-realtime-status={live.status}
      >
        <header className="flex items-center gap-2 border-b bg-card px-4 py-2.5 max-tab:px-2">
          <Button asChild variant="ghost" size="icon" className="tab:hidden">
            <Link href="/conversas" aria-label={t('back')}>
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-bold text-ink">{row.shown_name}</h2>
            <p className="truncate text-xs text-muted-foreground">
              {t('channelKind')} · {row.channel_name}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="desk:hidden"
            aria-label={t('openCard')}
            title={t('openCard')}
            onClick={() => setCard(true)}
          >
            <Users aria-hidden="true" />
          </Button>
        </header>
        <div
          ref={box}
          data-testid="thread-scroll"
          className="min-h-0 flex-1 overflow-y-auto px-4 py-3 max-tab:px-3"
          onScroll={(e) => {
            const el = e.currentTarget
            nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX
          }}
        >
          {more && messages.length > 0 ? (
            <div className="pb-3 text-center">
              <Button type="button" variant="outline" size="sm" onClick={older}>
                {t('older')}
              </Button>
            </div>
          ) : null}
          <ul className="flex flex-col gap-2">
            {messages.map((m, i) => {
              const day = dayOf(m.created_at)
              const newDay = i === 0 || dayOf(messages[i - 1].created_at) !== day
              return [
                newDay ? (
                  <li key={day} className="my-1 text-center">
                    <span className="rounded-full bg-muted px-3 py-0.5 text-xs font-semibold text-muted-foreground">
                      {day === today
                        ? t('today')
                        : formatInstant(m.created_at, locale, timezone, 'dayMonthYear')}
                    </span>
                  </li>
                ) : null,
                <MessageBubble
                  key={m.id}
                  message={m}
                  contactName={row.shown_name}
                  timezone={timezone}
                  onRetry={canReply ? retry : null}
                />,
              ]
            })}
          </ul>
        </div>
        {error ? (
          <p role="alert" className="bg-danger-soft px-4 py-2 text-sm text-danger">
            {t(`errors.${error}` as never)}
          </p>
        ) : null}
        {canReply ? (
          <Composer
            conversationId={row.id}
            onSent={() => {
              nearEnd.current = true
              router.refresh()
            }}
          />
        ) : null}
      </section>
      <aside
        aria-label={t('cardTitle')}
        className="w-80 shrink-0 overflow-y-auto border-l bg-background p-4 max-desk:hidden"
      >
        {side}
      </aside>
      <SidePanel
        open={card}
        onClose={() => setCard(false)}
        title={t('cardTitle')}
        cancelLabel={t('close')}
      >
        {side}
      </SidePanel>
    </div>
  )
}

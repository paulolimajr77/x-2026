'use client'
// Cabeçalho da conversa e faixa de quem cuida (B6Pausar, B6Devolver, B6Caixa). Só consome
// conversationCommand; tudo o que é de IA só com o módulo.
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Sparkles,
  TriangleAlert,
  UserRound,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { MoreMenu, type MoreMenuItem } from '@/components/layout/MoreMenu'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  assignConversation,
  pauseAi,
  resumeAi,
  setContactInternal,
  setConversationStatus,
  type InboxResult,
} from '@/lib/inbox/actions'
import { conversationCommand, pauseEndLabel } from '@/lib/inbox/command'
import type { Assignee, InboxRow } from '@/lib/inbox/types'
import { cn } from '@/lib/utils'

export function ConversationHeader({
  row,
  now,
  timezone,
  canReply,
  ai,
  me,
  assignees,
  onError,
  onActed,
  onOpenCard,
}: {
  row: InboxRow
  now: Date
  timezone: string
  canReply: boolean
  ai: boolean
  me: string
  assignees: Assignee[]
  onError: (code: string | null) => void
  /** Relê o fio depois de um gesto (certo ou recusado). */
  onActed: () => void
  onOpenCard: () => void
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [confirm, setConfirm] = useState<'close' | 'reopen' | 'assign' | 'internal' | null>(null)
  /** Quem vai receber a conversa encerrada, depois do "sim". */
  const [pick, setPick] = useState('')
  const [resumeOnClose, setResumeOnClose] = useState(true)
  const command = conversationCommand(row, now)
  const closed = row.status === 'closed'
  const assigneeName = row.assignee_name || t('noName')

  const act = (call: () => Promise<InboxResult>) => {
    onError(null)
    startTransition(async () => {
      const res = await call().catch(() => null)
      if (!res?.ok) onError(res ? res.error : 'generic')
      // Certo ou não, a tela volta a mostrar o que o banco tem.
      onActed()
      startTransition(() => router.refresh())
    })
  }
  const assign = (userId: string | null) =>
    act(() => assignConversation(clinic, row.id, userId, row.assignee_id))
  const pause = (minutes: 30 | 120 | null) => act(() => pauseAi(clinic, row.id, minutes))
  const resume = () => act(() => resumeAi(clinic, row.id))
  const internal = row.is_internal
  const chipKey =
    command.who === 'internal'
      ? 'control.chipInternal'
      : command.aiActive
        ? 'control.chipActive'
        : 'control.chipPaused'

  const aiItems = [
    ...(command.canPauseTimed
      ? [
          { key: 'pause30', label: t('control.pause30'), run: () => pause(30) },
          { key: 'pause120', label: t('control.pause120'), run: () => pause(120) },
        ]
      : []),
    ...(command.canPauseUntilReturn && (command.aiActive || command.pausedUntil)
      ? [{ key: 'pauseUntil', label: t('control.pauseUntilReturn'), run: () => pause(null) }]
      : []),
    ...(command.canResume
      ? [
          {
            key: 'resume',
            label: t('control.resume'),
            hint: t(command.resumeReleases ? 'control.resumeReleases' : 'control.resumeNow'),
            run: resume,
          },
        ]
      : []),
  ]
  const showChip = ai && (!closed || command.canResume)
  const chip = (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      data-testid="ai-chip"
      className={cn(command.aiActive && 'border-transparent bg-ai-soft text-ai-ink')}
    >
      <Sparkles aria-hidden="true" />
      {t(chipKey)}
      {canReply ? <ChevronDown aria-hidden="true" /> : null}
    </Button>
  )

  // Marcar o contato como interno (equipe, fornecedor): a IA nunca responde a ele.
  const internalItem: MoreMenuItem[] =
    canReply && ai
      ? [
          {
            key: 'internal',
            label: internal ? t('control.internalOff') : t('control.internalOn'),
            description: internal ? t('control.internalOffHint') : t('control.internalOnHint'),
            onSelect: () => setConfirm('internal'),
          },
        ]
      : []
  const more: MoreMenuItem[] = !canReply
    ? []
    : closed
      ? [
          {
            key: 'reopen',
            label: t('control.reopen'),
            description: t('control.reopenHint'),
            onSelect: () => setConfirm('reopen'),
          },
        ]
      : [
          {
            key: 'close',
            label: t('control.close'),
            description: t('control.closeHint'),
            onSelect: () => {
              setResumeOnClose(true)
              setConfirm('close')
            },
          },
        ]
  const offerResume = confirm === 'close' && ai && command.canResume

  const strip = () => {
    if (!ai || closed) return null
    // Pediu uma pessoa e ninguém respondeu depois (o mesmo do selo e do filtro).
    if (command.who === 'waiting' && row.waiting_human) {
      return (
        <div className="flex flex-wrap items-center gap-2 border-b bg-warn-soft px-4 py-2.5 text-sm text-warn">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 font-bold">{t('control.waitingPerson')}</span>
          {canReply ? (
            <Button type="button" size="sm" disabled={pending} onClick={() => assign(me)}>
              {t('control.take')}
            </Button>
          ) : null}
        </div>
      )
    }
    if (command.who === 'internal') {
      return (
        <div
          className="flex flex-wrap items-center gap-2 border-b bg-muted px-4 py-2 text-sm"
          data-testid="internal-strip"
        >
          <Sparkles aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{t('control.internalStrip')}</span>
        </div>
      )
    }
    const text =
      command.who === 'person'
        ? t('control.withPerson', { name: assigneeName })
        : command.pausedUntil
          ? t('badges.aiPausedUntil', {
              time: pauseEndLabel(command.pausedUntil, now, locale, timezone, (time) =>
                t('pauseTomorrow', { time }),
              ),
            })
          : null
    if (!text) return null
    return (
      <div
        className="flex flex-wrap items-center gap-2 border-b bg-ai-soft px-4 py-2 text-sm text-ai-ink"
        data-testid="ai-strip"
      >
        <Sparkles aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 break-words">{text}</span>
        {canReply ? (
          <Button type="button" variant="link" size="sm" disabled={pending} onClick={resume}>
            {t('control.resume')}
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <>
      <header className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-2.5 max-tab:px-2">
        <Button asChild variant="ghost" size="icon" className="tab:hidden">
          <Link href="/conversas" aria-label={t('back')}>
            <ChevronLeft aria-hidden="true" />
          </Link>
        </Button>
        <div className="min-w-[9rem] flex-1">
          <h2 className="truncate font-bold text-ink">{row.shown_name}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {t('channelKind')} · {row.channel_name}
          </p>
        </div>
        {canReply || showChip ? (
          <div className="flex flex-wrap items-center gap-2 max-desk:order-last max-desk:basis-full">
            {canReply ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" disabled={pending}>
                    <UserRound aria-hidden="true" />
                    {t('control.assign')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64" data-testid="assign-menu">
                  {assignees.map((person) => (
                    <DropdownMenuItem
                      key={person.user_id}
                      onSelect={() => {
                        if (person.user_id === row.assignee_id) return
                        // Atribuir encerrada reabre: troca de estado pede confirmação.
                        if (!closed) return assign(person.user_id)
                        setPick(person.user_id)
                        setConfirm('assign')
                      }}
                    >
                      <span className="min-w-0 flex-1 break-words">
                        {person.name || t('noName')}
                      </span>
                      {person.user_id === row.assignee_id ? <Check aria-hidden="true" /> : null}
                    </DropdownMenuItem>
                  ))}
                  {/* Soltar encerrada também reabriria; "Devolver à IA" solta sem reabrir. */}
                  {row.assignee_id && !closed ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => assign(null)}>
                        {t('control.release')}
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {!showChip ? null : canReply && aiItems.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>{chip}</DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64" data-testid="ai-menu">
                  {aiItems.map((item) => (
                    <DropdownMenuItem key={item.key} onSelect={item.run}>
                      <span className="flex min-w-0 flex-col">
                        <span className="font-bold">{item.label}</span>
                        {'hint' in item ? (
                          <span className="text-xs text-muted-foreground">{item.hint}</span>
                        ) : null}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <span
                data-testid="ai-chip"
                className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold"
              >
                <Sparkles aria-hidden="true" className="size-4" />
                {t(chipKey)}
              </span>
            )}
            <MoreMenu items={[...more, ...internalItem]} testId="conversation-menu" />
          </div>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="desk:hidden"
          aria-label={t('openCard')}
          title={t('openCard')}
          onClick={onOpenCard}
        >
          <Users aria-hidden="true" />
        </Button>
      </header>
      {strip()}
      {confirm ? (
        <ConfirmDialog
          title={t(confirm === 'internal' ? 'control.internalTitle' : `control.${confirm}Title`)}
          description={t(
            confirm === 'internal'
              ? internal
                ? 'control.internalOffText'
                : 'control.internalOnText'
              : `control.${confirm}Text`,
            { name: row.shown_name },
          )}
          confirmLabel={t(
            confirm === 'assign'
              ? 'control.assignReopen'
              : confirm === 'internal'
                ? internal
                  ? 'control.internalOff'
                  : 'control.internalOn'
                : `control.${confirm}`,
          )}
          pending={pending}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            const status = confirm === 'close' ? 'closed' : 'open'
            const also = offerResume && resumeOnClose
            setConfirm(null)
            if (confirm === 'assign') return assign(pick)
            if (confirm === 'internal')
              return act(() => setContactInternal(clinic, row.id, !internal))
            act(() => setConversationStatus(clinic, row.id, status, also))
          }}
        >
          {offerResume ? (
            <label className="flex items-start gap-2.5 text-sm">
              <Checkbox
                checked={resumeOnClose}
                onCheckedChange={(v) => setResumeOnClose(v === true)}
              />
              <span className="flex flex-col">
                <span className="font-bold">{t('control.resume')}</span>
                <span className="text-xs text-muted-foreground">
                  {t(command.resumeReleases ? 'control.resumeReleases' : 'control.resumeNow')}
                </span>
              </span>
            </label>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  )
}
